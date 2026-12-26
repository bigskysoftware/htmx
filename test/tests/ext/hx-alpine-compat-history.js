 describe('hx-history-cache + hx-alpine-compat integration', function () {

    let extBackup;
    let historyElt;

    before(async () => {
        extBackup = backupExtensions();
        clearExtensions();
        htmx.config.extensions = 'history-cache,alpine-compat';
        htmx.__approvedExt = 'history-cache,alpine-compat';

        let historyCacheScript = document.createElement('script');
        historyCacheScript.src = '../src/ext/hx-history-cache.js';
        await new Promise(resolve => {
            historyCacheScript.onload = resolve;
            document.head.appendChild(historyCacheScript);
        });

        if (!window.Alpine) {
            await new Promise(resolve => {
                let alpineScript = document.createElement('script');
                alpineScript.defer = true;
                alpineScript.src = '../test/lib/alpine.js';
                document.addEventListener('alpine:init', resolve, { once: true });
                document.head.appendChild(alpineScript);
            });
        }

        let alpineCompatScript = document.createElement('script');
        alpineCompatScript.src = '../src/ext/hx-alpine-compat.js';
        await new Promise(resolve => {
            alpineCompatScript.onload = resolve;
            document.head.appendChild(alpineCompatScript);
        });
    });

    after(() => {
        restoreExtensions(extBackup);
    });

    beforeEach(() => {
        setupTest();
        sessionStorage.clear();
        htmx.config.historyCache = { size: 10, refreshOnMiss: false, disable: false, swapStyle: 'innerHTML' };

        historyElt = document.createElement('div');
        historyElt.setAttribute('hx-history-elt', '');
        historyElt.innerHTML = '<p>initial content</p>';
        playground().appendChild(historyElt);
    });

    afterEach(() => {
        cleanupTest();
        sessionStorage.clear();
    });

    // -------------------------------------------------------------------------
    // Alpine state round-trips
    // -------------------------------------------------------------------------

    async function saveAndRestoreAlpine(setupFn) {
        let cachedPath = location.pathname + location.search;
        createProcessedHTML(`
            <div hx-history-elt></div>
            <button hx-get="/page2" hx-push-url="/page2">go</button>
        `);
        historyElt = playground().querySelector('[hx-history-elt]');
        setupFn(historyElt);
        htmx.process(historyElt);
        await htmx.timeout(50);

        mockResponse('GET', '/page2', '<p>page 2</p>');
        playground().querySelector('button').click();
        await forRequest();

        let index = JSON.parse(sessionStorage.getItem('htmx-history-index') || '[]');
        let htmxId = index[index.length - 1];
        history.replaceState({ htmx: true, htmxId }, '', cachedPath);
        await new Promise(resolve => {
            document.addEventListener('htmx:history:cache:after:restore', resolve, { once: true });
            htmx.__restoreHistory(history.state, cachedPath);
        });
        await htmx.timeout(50);
        return historyElt;
    }

    it('restores mutated Alpine counter after user interaction', async function () {
        let cachedPath = location.pathname + location.search;
        createProcessedHTML(`
            <div hx-history-elt></div>
            <button hx-get="/page2" hx-push-url="/page2">go</button>
        `);
        historyElt = playground().querySelector('[hx-history-elt]');
        historyElt.innerHTML = '<div x-data="{ count: 0 }"><span x-text="count"></span></div>';
        htmx.process(historyElt);
        await htmx.timeout(50);

        let component = historyElt.querySelector('[x-data]');
        Alpine.$data(component).count = 42;
        await htmx.timeout(10);

        mockResponse('GET', '/page2', '<p>page 2</p>');
        playground().querySelector('button').click();
        await forRequest();

        let index = JSON.parse(sessionStorage.getItem('htmx-history-index') || '[]');
        let htmxId = index[index.length - 1];
        history.replaceState({ htmx: true, htmxId }, '', cachedPath);
        await new Promise(resolve => {
            document.addEventListener('htmx:history:cache:after:restore', resolve, { once: true });
            htmx.__restoreHistory(history.state, cachedPath);
        });
        await htmx.timeout(50);

        assert.equal(historyElt.querySelector('span').textContent, '42');
    });

    it('restores mutated Alpine string after user interaction', async function () {
        let cachedPath = location.pathname + location.search;
        createProcessedHTML(`
            <div hx-history-elt></div>
            <button hx-get="/page2" hx-push-url="/page2">go</button>
        `);
        historyElt = playground().querySelector('[hx-history-elt]');
        historyElt.innerHTML = '<div x-data="{ name: \'initial\' }"><span x-text="name"></span></div>';
        htmx.process(historyElt);
        await htmx.timeout(50);

        Alpine.$data(historyElt.querySelector('[x-data]')).name = 'changed';
        await htmx.timeout(10);

        mockResponse('GET', '/page2', '<p>page 2</p>');
        playground().querySelector('button').click();
        await forRequest();

        let index = JSON.parse(sessionStorage.getItem('htmx-history-index') || '[]');
        let htmxId = index[index.length - 1];
        history.replaceState({ htmx: true, htmxId }, '', cachedPath);
        await new Promise(resolve => {
            document.addEventListener('htmx:history:cache:after:restore', resolve, { once: true });
            htmx.__restoreHistory(history.state, cachedPath);
        });
        await htmx.timeout(50);

        assert.equal(historyElt.querySelector('span').textContent, 'changed');
    });

    it('restores nested x-data components independently', async function () {
        let elt = await saveAndRestoreAlpine(root => {
            root.innerHTML =
                '<div x-data="{ outer: \'A\' }">' +
                '  <span id="outer-val" x-text="outer"></span>' +
                '  <div x-data="{ inner: 42 }">' +
                '    <span id="inner-val" x-text="inner"></span>' +
                '  </div>' +
                '</div>';
        });
        assert.equal(elt.querySelector('#outer-val').textContent, 'A');
        assert.equal(elt.querySelector('#inner-val').textContent, '42');
    });

    it('does not duplicate teleported content after history restore', async function () {
        let cachedPath = location.pathname + location.search;
        createProcessedHTML(`
            <div id="tp-target"></div>
            <div hx-history-elt></div>
            <button hx-get="/page2" hx-push-url="/page2">go</button>
        `);
        historyElt = playground().querySelector('[hx-history-elt]');
        historyElt.innerHTML =
            '<div x-data="{ open: true }">' +
            '  <template x-teleport="#tp-target"><div class="tp-content">teleported</div></template>' +
            '</div>';
        htmx.process(historyElt);
        await htmx.timeout(50);

        mockResponse('GET', '/page2', '<p>page 2</p>');
        playground().querySelector('button').click();
        await forRequest();

        let index = JSON.parse(sessionStorage.getItem('htmx-history-index') || '[]');
        let htmxId = index[index.length - 1];
        history.replaceState({ htmx: true, htmxId }, '', cachedPath);
        await new Promise(resolve => {
            document.addEventListener('htmx:history:cache:after:restore', resolve, { once: true });
            htmx.__restoreHistory(history.state, cachedPath);
        });
        await htmx.timeout(50);

        let teleportTarget = playground().querySelector('#tp-target');
        assert.equal(teleportTarget.querySelectorAll('.tp-content').length, 1);
    });

    it('does not throw when restoring state with getter and method properties', async function () {
        let elt = await saveAndRestoreAlpine(root => {
            root.innerHTML =
                '<div x-data="{' +
                '  selectedCategory: \'all\',' +
                '  searchTerm: \'htmx\',' +
                '  cartItems: 3,' +
                '  products: [],' +
                '  get filteredProducts() { return this.products; },' +
                '  addToCart(p) { this.cartItems++; }' +
                '}">' +
                '  <span id="cart" x-text="cartItems"></span>' +
                '  <span id="cat" x-text="selectedCategory"></span>' +
                '</div>';
        });
        // Plain data restored, no exception thrown
        assert.equal(elt.querySelector('#cart').textContent, '3');
        assert.equal(elt.querySelector('#cat').textContent, 'all');
    });

    it('saves Alpine state without destroying the live history target', async function () {
        createProcessedHTML(`
            <div hx-history-elt></div>
            <button hx-get="/page2" hx-push-url="/page2" hx-target="#area">go</button>
            <div id="area"></div>
        `);
        historyElt = playground().querySelector('[hx-history-elt]');
        historyElt.innerHTML =
            '<div x-data="{ count: 0 }">' +
            '  <span x-text="count"></span>' +
            '  <button type="button" id="inc" @click="count++">inc</button>' +
            '</div>';
        htmx.process(historyElt);
        await htmx.timeout(50);

        let component = historyElt.querySelector('[x-data]');
        Alpine.$data(component).count = 7;
        await htmx.timeout(10);

        let destroyedLiveTarget = false;
        let originalDestroyTree = Alpine.destroyTree;
        Alpine.destroyTree = function (root, walker) {
            if (root === historyElt) destroyedLiveTarget = true;
            return originalDestroyTree.call(this, root, walker);
        };

        let savedContent = null;
        document.addEventListener('htmx:history:cache:after:save', e => {
            savedContent = e.detail.content;
        }, { once: true });

        mockResponse('GET', '/page2', '<p>page 2</p>');
        playground().querySelector('[hx-get="/page2"]').click();
        await forRequest();
        Alpine.destroyTree = originalDestroyTree;

        assert.isFalse(destroyedLiveTarget);
        assert.equal(Alpine.$data(component).count, 7);
        component.querySelector('#inc').click();
        await htmx.timeout(10);
        assert.equal(historyElt.querySelector('span').textContent, '8');
        let snapshot = document.createElement('div');
        snapshot.innerHTML = savedContent;
        assert.equal(JSON.parse(snapshot.querySelector('[x-data]').getAttribute('data-alpine-state')).count, 7);
    });

});
