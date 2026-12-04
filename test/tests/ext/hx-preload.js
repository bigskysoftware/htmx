describe('hx-preload attribute', function() {

    let extBackup;

    before(async () => {
        extBackup = backupExtensions();
        clearExtensions();
        let script = document.createElement('script');
        script.src = '../src/ext/hx-preload.js';
        await new Promise(resolve => {
            script.onload = resolve;
            document.head.appendChild(script);
        });
    })

    after(() => {
        restoreExtensions(extBackup);
    })

    beforeEach(() => {
        setupTest(this.currentTest)
    })

    afterEach(() => {
        cleanupTest(this.currentTest)
    })

    it('preloads on mousedown with bare attribute on hx-get element', async function () {
        mockResponse('GET', '/test', 'Preloaded')
        let btn = createProcessedHTML('<button hx-get="/test" hx-preload>Click</button>');
        btn.dispatchEvent(new Event('mousedown'))
        await htmx.timeout(20)
        assert.isDefined(btn._htmx.preload)
    })

    it('preloads on mousedown with bare attribute on boosted anchor', async function () {
        mockResponse('GET', '/test', 'Preloaded')
        let div = createProcessedHTML('<div hx-boost:inherited="true"><a id="a1" href="/test" hx-preload>Link</a></div>');
        let a = div.querySelector('#a1')
        a.dispatchEvent(new Event('mousedown'))
        await htmx.timeout(20)
        assert.isDefined(a._htmx.preload)
    })

    it('does not preload with bare attribute on non-hx-get element', async function () {
        mockResponse('POST', '/test', 'Posted')
        let btn = createProcessedHTML('<button hx-post="/test" hx-preload>Click</button>');
        btn.dispatchEvent(new Event('mousedown'))
        await htmx.timeout(20)
        assert.isUndefined(btn._htmx?.preload)
    })

    it('preloads on specified event', async function () {
        mockResponse('GET', '/test', 'Preloaded')
        let btn = createProcessedHTML('<button hx-get="/test" hx-preload="mouseenter">Click</button>');
        btn.dispatchEvent(new Event('mouseenter'))
        await htmx.timeout(20)
        assert.isDefined(btn._htmx.preload)
    })

    it('does not preload POST requests', async function () {
        mockResponse('POST', '/test', 'Posted')
        let btn = createProcessedHTML('<button hx-post="/test" hx-preload="mouseenter">Click</button>');
        btn.dispatchEvent(new Event('mouseenter'))
        await htmx.timeout(20)
        assert.isUndefined(btn._htmx.preload)
    })

    it('uses default 5s timeout', async function () {
        mockResponse('GET', '/test', 'Response')
        let btn = createProcessedHTML('<button hx-get="/test" hx-preload="mouseenter">Click</button>');
        btn.dispatchEvent(new Event('mouseenter'))
        await htmx.timeout(20)
        assert.isTrue(btn._htmx.preload.expiresAt > Date.now() + 4000)
    })

    it('respects custom timeout', async function () {
        mockResponse('GET', '/test', 'Response')
        let btn = createProcessedHTML('<button hx-get="/test" hx-preload="mouseenter timeout:100ms">Click</button>');
        btn.dispatchEvent(new Event('mouseenter'))
        await htmx.timeout(20)
        assert.isTrue(btn._htmx.preload.expiresAt < Date.now() + 200)
    })

    it('skips duplicate preload events', async function () {
        mockResponse('GET', '/test', 'Response')
        let btn = createProcessedHTML('<button hx-get="/test" hx-preload="mouseenter">Click</button>');
        btn.dispatchEvent(new Event('mouseenter'))
        await htmx.timeout(10)
        let firstPreload = btn._htmx.preload
        btn.dispatchEvent(new Event('mouseenter'))
        assert.equal(btn._htmx.preload, firstPreload)
    })

    it('works with different event types', async function () {
        mockResponse('GET', '/test', 'Response')
        let btn = createProcessedHTML('<button hx-get="/test" hx-preload="focus">Click</button>');
        btn.dispatchEvent(new Event('focus'))
        await htmx.timeout(20)
        assert.isDefined(btn._htmx.preload)
    })

    it('works with multiple event types', async function () {
        mockResponse('GET', '/test', 'Response')
        let btn = createProcessedHTML('<button hx-get="/test" hx-preload="focus, foo">Click</button>');
        btn.dispatchEvent(new Event('foo'))
        await htmx.timeout(20)
        assert.isDefined(btn._htmx.preload)
    })

    it('auto-preloads boosted anchors by default', async function () {
        mockResponse('GET', '/test', 'Preloaded')
        let div = createProcessedHTML('<div hx-boost:inherited="true"><a id="a1" href="/test">Link</a></div>');
        let a = div.querySelector('#a1')
        a.dispatchEvent(new Event('mousedown'))
        await htmx.timeout(20)
        assert.isDefined(a._htmx.preload)
    })

    it('does not auto-preload boosted anchors when autoBoost is false', async function () {
        htmx.config.preload = { autoBoost: false }
        try {
            mockResponse('GET', '/test', 'Preloaded')
            let div = createProcessedHTML('<div hx-boost:inherited="true"><a id="a1" href="/test">Link</a></div>');
            let a = div.querySelector('#a1')
            a.dispatchEvent(new Event('mousedown'))
            await htmx.timeout(20)
            assert.isUndefined(a._htmx?.preload)
        } finally {
            delete htmx.config.preload
        }
    })

    it('builds URL with form params', async function () {
        mockResponse('GET', /\/test\?name=test/, 'Response')
        let form = createProcessedHTML('<form><input name="name" value="test"><button hx-get="/test" hx-preload="mouseenter">Click</button></form>');
        let btn = form.querySelector('button')
        btn.dispatchEvent(new Event('mouseenter'))
        await htmx.timeout(20)
        assert.isTrue(btn._htmx.preload.action.endsWith('/test?name=test'))
    })

    it('reuses preload with relative URL', async function () {
        let fetchCount = 0;
        mockResponse('GET', 'test', () => { fetchCount++; return 'Response'; })
        let btn = createProcessedHTML('<button hx-get="test" hx-preload="mouseenter">Click</button>');
        btn.dispatchEvent(new Event('mouseenter'))
        await htmx.timeout(20)
        assert.equal(fetchCount, 1, 'preload should fetch')
        btn.click()
        await htmx.timeout(20)
        assert.equal(fetchCount, 1, 'click should reuse preload, not fetch again')
    })

    it('includes HX-Request-Type header in preload fetch', async function () {
        mockResponse('GET', '/test', 'Response')
        let btn = createProcessedHTML('<button hx-get="/test" hx-preload="mouseenter">Click</button>');
        btn.dispatchEvent(new Event('mouseenter'))
        await htmx.timeout(20)
        assert.equal(lastFetch().request.headers['HX-Request-Type'], 'partial')
    })

    it('reuses preload with URL containing fragment', async function () {
        let fetchCount = 0;
        mockResponse('GET', '/test', () => { fetchCount++; return 'Response'; })
        let btn = createProcessedHTML('<button hx-get="/test#section" hx-preload="mouseenter">Click</button>');
        btn.dispatchEvent(new Event('mouseenter'))
        await htmx.timeout(20)
        assert.equal(fetchCount, 1, 'preload should fetch')
        btn.click()
        await htmx.timeout(20)
        assert.equal(fetchCount, 1, 'click should reuse preload, not fetch again')
    })

    it('swaps a reused preload when the request is not aborted', async function () {
        mockResponse('GET', '/test', 'Preloaded')
        let btn = createProcessedHTML('<button hx-get="/test" hx-preload="mouseenter">Click</button>');
        btn.dispatchEvent(new Event('mouseenter'))
        await htmx.timeout(20)
        btn.click()
        await htmx.timeout(20)
        assert.equal(btn.textContent, 'Preloaded')
    })

    it('does not swap a reused preload after hx-sync replace aborts it', async function () {
        let pendingA = []
        mockResponse('GET', /\/reply\?name=A/, () => new Promise(resolve => pendingA.push(resolve)))
        mockResponse('GET', /\/reply\?name=B/, 'B')
        createProcessedHTML(`
            <div id="buttons">
                <button id="a" hx-get="/reply?name=A" hx-sync="#buttons:replace" hx-target="#result" hx-preload="mouseover">A</button>
                <button id="b" hx-get="/reply?name=B" hx-sync="#buttons:replace" hx-target="#result">B</button>
            </div>
            <span id="result"></span>
        `)
        let a = find('#a')
        a.dispatchEvent(new Event('mouseover'))
        await htmx.timeout(20)
        assert.equal(pendingA.length, 1, 'hover should start one preload')
        a.click()
        await htmx.timeout(20)
        assert.equal(pendingA.length, 1, 'click should reuse the preload')
        find('#b').click()
        await htmx.timeout(30)
        assert.equal(find('#result').textContent, 'B')
        pendingA.forEach(release => release('A'))
        await htmx.timeout(30)
        assert.equal(find('#result').textContent, 'B')
    })

    it('does not swap a reused preload after htmx:abort', async function () {
        let pendingA = []
        mockResponse('GET', '/reply', () => new Promise(resolve => pendingA.push(resolve)))
        createProcessedHTML(`
            <button id="a" hx-get="/reply" hx-target="#result" hx-preload="mouseover">A</button>
            <span id="result"></span>
        `)
        let a = find('#a')
        a.dispatchEvent(new Event('mouseover'))
        await htmx.timeout(20)
        a.click()
        await htmx.timeout(20)
        htmx.trigger(a, 'htmx:abort')
        await htmx.timeout(20)
        pendingA.forEach(release => release('A'))
        await htmx.timeout(30)
        assert.equal(find('#result').textContent, '')
    })
})
