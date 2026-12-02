describe('hx-sse SSE extension', function() {

    let extBackup;
    let docListeners = [];

    function onDoc(event, handler) {
        document.addEventListener(event, handler);
        docListeners.push({event, handler});
    }

    before(async () => {
        extBackup = backupExtensions();
        clearExtensions();

        htmx.config.extensions = 'sse';
        htmx.__approvedExt = 'sse';

        let script = document.createElement('script');
        script.src = '../src/ext/hx-sse.js';
        await new Promise(resolve => {
            script.onload = resolve;
            document.head.appendChild(script);
        });

        if (!htmx.__registeredExt.has('sse')) {
            throw new Error('SSE extension failed to register - check approval');
        }
    });

    after(() => {
        restoreExtensions(extBackup);
    });

    afterEach(function() {
        // Clean up document-level listeners added during tests
        for (let l of docListeners) {
            document.removeEventListener(l.event, l.handler);
        }
        docListeners = [];

        // Restore document.hidden if overridden
        Object.defineProperty(document, 'hidden', {value: false, configurable: true});

        cleanupTest()
    })

    it('basic one-off SSE stream works', async function() {
        const stream = mockStreamResponse('/stream');
        createProcessedHTML('<button hx-get="/stream" hx-swap="innerHTML">Stream</button>');

        find('button').click();
        await htmx.timeout(1);

        stream.send('message 1');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'message 1');

        stream.send('message 2');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'message 2');

        stream.close();
    });

    it('continuous stream reconnects with exponential backoff', async function() {
        const stream = mockStreamResponse('/reconnect');
        createProcessedHTML('<button hx-get="/reconnect" hx-config="sse.reconnect:true sse.reconnectDelay:50ms sse.reconnectMaxAttempts:3 sse.reconnectJitter:0" hx-swap="innerHTML">Connect</button>');

        let reconnectAttempts = 0;

        onDoc('htmx:sse:before:connection', (e) => {
            if (e.detail.connection.attempt > 0) {
                reconnectAttempts++;
            }
        });

        find('button').click();
        await htmx.timeout(1);

        stream.send('first');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'first');

        stream.close();
        await waitForEvent('htmx:sse:after:connection');

        assert.equal(reconnectAttempts, 1, 'Should attempt to reconnect');

        stream.send('second');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'second');

        stream.close();
    });

    it('Last-Event-ID header sent on reconnect', async function() {
        this.timeout(5000);
        const stream = mockStreamResponse('/with-id');
        createProcessedHTML('<button hx-get="/with-id" hx-config="sse.reconnect:true sse.reconnectDelay:50ms sse.reconnectMaxAttempts:2" hx-swap="innerHTML">Connect</button>');

        let lastEventIdSent = null;
        onDoc('htmx:sse:before:connection', (e) => {
            if (e.detail.connection.attempt > 0) {
                lastEventIdSent = e.detail.connection.lastEventId;
            }
        });

        find('button').click();
        await htmx.timeout(1);

        stream.send('first message', null, 'msg-123');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'first message');

        await new Promise(r => setTimeout(r, 50));

        stream.close();
        await waitForEvent('htmx:sse:after:connection', 5000);

        assert.equal(lastEventIdSent, 'msg-123', 'Should send last event ID on reconnect');

        const lastCall = lastFetch();
        assert.equal(lastCall.request.headers['Last-Event-ID'], 'msg-123', 'Last-Event-ID header should be set');

        stream.close();
    });

    it('events without id inherit the buffered event ID', async function() {
        const stream = mockStreamResponse('/inherited-id');
        createProcessedHTML('<button hx-get="/inherited-id" hx-swap="innerHTML">Connect</button>');

        let ids = [];
        onDoc('htmx:sse:before:message', (e) => {
            ids.push(e.detail.message.id);
        });

        find('button').click();
        await htmx.timeout(1);

        stream.sendRaw('id: 42\ndata: first\n\n');
        await waitForEvent('htmx:sse:after:message');
        stream.sendRaw('data: second\n\n');
        await waitForEvent('htmx:sse:after:message');

        assert.deepEqual(ids, ['42', '42']);
        stream.close();
    });

    it('empty id clears the connection cursor', async function() {
        const stream = mockStreamResponse('/clear-id');
        createProcessedHTML('<button hx-get="/clear-id" hx-swap="innerHTML">Connect</button>');

        let lastMessageId = null;
        onDoc('htmx:sse:before:message', (e) => {
            lastMessageId = e.detail.message.id;
        });

        find('button').click();
        await htmx.timeout(1);

        stream.sendRaw('id: 42\ndata: first\n\n');
        await waitForEvent('htmx:sse:after:message');
        stream.sendRaw('id:\ndata: reset\n\n');
        await waitForEvent('htmx:sse:after:message');

        assert.equal(lastMessageId, '');
        assert.equal(find('button')._htmx.sse.lastEventId, '');
        stream.close();
    });

    it('clearing the event ID removes a stale reconnect header', async function() {
        this.timeout(5000);
        const stream = mockStreamResponse('/clear-reconnect-id');
        createProcessedHTML('<button hx-get="/clear-reconnect-id" hx-config="sse.reconnect:true sse.reconnectDelay:10ms sse.reconnectMaxAttempts:2 sse.reconnectJitter:0" hx-swap="innerHTML">Connect</button>');

        find('button').click();
        await htmx.timeout(1);

        stream.sendRaw('id: 42\ndata: first\n\n');
        await waitForEvent('htmx:sse:after:message');
        stream.close();
        await waitForEvent('htmx:sse:after:connection', 1000);

        let reconnectCall = fetchMock.getLastCall();
        assert.equal(reconnectCall.request.headers['Last-Event-ID'], '42');

        stream.sendRaw('id:\ndata: reset\n\n');
        await waitForEvent('htmx:sse:after:message');
        stream.close();
        await waitForEvent('htmx:sse:after:connection', 1000);

        reconnectCall = fetchMock.getLastCall();
        assert.isFalse(
            Object.keys(reconnectCall.request.headers).some(name => name.toLowerCase() === 'last-event-id'),
            'Cleared Last-Event-ID header should not be sent'
        );
    });

    it('id-only blocks update the reconnect cursor without message events', async function() {
        this.timeout(5000);
        const stream = mockStreamResponse('/id-only');
        createProcessedHTML('<button hx-get="/id-only" hx-config="sse.reconnect:true sse.reconnectDelay:10ms sse.reconnectMaxAttempts:1 sse.reconnectJitter:0" hx-swap="innerHTML">Connect</button>');

        let beforeMessages = 0;
        let afterMessages = 0;
        onDoc('htmx:sse:before:message', () => { beforeMessages++; });
        onDoc('htmx:sse:after:message', () => { afterMessages++; });

        find('button').click();
        await htmx.timeout(1);

        stream.sendRaw('id: cursor-7\n\n');
        await htmx.timeout(20);

        assert.equal(find('button')._htmx.sse.lastEventId, 'cursor-7');
        assert.equal(beforeMessages, 0);
        assert.equal(afterMessages, 0);
        assertTextContentIs('button', 'Connect');

        stream.close();
        await waitForEvent('htmx:sse:after:connection', 1000);

        assert.equal(fetchMock.getLastCall().request.headers['Last-Event-ID'], 'cursor-7');
    });

    it('empty id-only blocks clear the reconnect cursor', async function() {
        this.timeout(5000);
        const stream = mockStreamResponse('/empty-id-only');
        createProcessedHTML('<button hx-get="/empty-id-only" hx-config="sse.reconnect:true sse.reconnectDelay:10ms sse.reconnectMaxAttempts:1 sse.reconnectJitter:0" hx-swap="innerHTML">Connect</button>');

        find('button').click();
        await htmx.timeout(1);

        stream.sendRaw('id: 42\ndata: first\n\n');
        await waitForEvent('htmx:sse:after:message');

        let beforeMessages = 0;
        let afterMessages = 0;
        onDoc('htmx:sse:before:message', () => { beforeMessages++; });
        onDoc('htmx:sse:after:message', () => { afterMessages++; });

        stream.sendRaw('id:\n\n');
        await htmx.timeout(20);

        assert.equal(find('button')._htmx.sse.lastEventId, '');
        assert.equal(beforeMessages, 0);
        assert.equal(afterMessages, 0);

        stream.close();
        await waitForEvent('htmx:sse:after:connection', 1000);

        assert.isFalse(
            Object.keys(fetchMock.getLastCall().request.headers).some(name => name.toLowerCase() === 'last-event-id'),
            'Empty ID-only block should clear Last-Event-ID header'
        );
    });

    it('event IDs containing NULL remain ignored', async function() {
        const stream = mockStreamResponse('/null-id');
        createProcessedHTML('<button hx-get="/null-id" hx-swap="innerHTML">Connect</button>');

        let ids = [];
        onDoc('htmx:sse:before:message', (e) => {
            ids.push(e.detail.message.id);
        });

        find('button').click();
        await htmx.timeout(1);

        stream.sendRaw('id: 42\ndata: first\n\n');
        await waitForEvent('htmx:sse:after:message');
        stream.sendRaw('id: bad\0id\ndata: second\n\n');
        await waitForEvent('htmx:sse:after:message');

        assert.deepEqual(ids, ['42', '42']);
        assert.equal(find('button')._htmx.sse.lastEventId, '42');
        stream.close();
    });

    it('events fire correctly and can cancel operations', async function() {
        const stream = mockStreamResponse('/cancelable');
        createProcessedHTML('<button hx-get="/cancelable" hx-swap="innerHTML">Go</button>');

        let beforeConnectFired = false;
        let beforeMessageFired = false;
        let afterMessageFired = false;
        let connection;
        let messageConnections = [];

        onDoc('htmx:sse:before:connection', event => {
            beforeConnectFired = true;
            connection = event.detail.connection;
        });
        onDoc('htmx:sse:before:message', event => {
            beforeMessageFired = true;
            messageConnections.push(event.detail.connection);
        });
        onDoc('htmx:sse:after:message', event => {
            afterMessageFired = true;
            messageConnections.push(event.detail.connection);
        });

        find('button').click();
        await htmx.timeout(1);

        assert.isTrue(beforeConnectFired, 'sse:before:connection should fire');

        stream.send('test');
        await waitForEvent('htmx:sse:after:message');

        assert.isTrue(beforeMessageFired, 'sse:before:message should fire');
        assert.isTrue(afterMessageFired, 'sse:after:message should fire');
        assert.isTrue(messageConnections.every(value => value === connection));
        assertTextContentIs('button', 'test');

        stream.close();
    });

    it('element removal stops streaming and fires close event', async function() {
        const stream = mockStreamResponse('/removable');
        createProcessedHTML('<div id="container"><button hx-get="/removable" hx-config="sse.reconnect:true sse.reconnectDelay:50ms" hx-swap="innerHTML">Connect</button></div>');

        find('button').click();
        await htmx.timeout(1);

        stream.send('message 1');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'message 1');

        let closeFired = false;
        let closeReason = null;
        onDoc('htmx:sse:close', (e) => {
            closeFired = true;
            closeReason = e.detail.reason;
        });

        // Remove the element
        find('#container').innerHTML = '';
        await htmx.timeout(50);

        // Verify no further messages are processed
        let messageAfterRemoval = false;
        onDoc('htmx:sse:after:message', () => { messageAfterRemoval = true; });
        stream.send('message 2');
        await htmx.timeout(50);

        assert.isFalse(messageAfterRemoval, 'Should not process messages after element removal');
        assert.isTrue(closeFired, 'htmx:sse:close should fire');
        assert.equal(closeReason, 'removed', 'Close reason should be "removed"');

        stream.close();
    });

    it('HTTP vs SSE differentiation', async function() {
        mockResponse('GET', '/regular', 'HTTP response');
        createProcessedHTML('<button id="http" hx-get="/regular" hx-swap="innerHTML">HTTP</button>');

        find('#http').click()
        await forRequest();
        assertTextContentIs('#http', 'HTTP response');

        const stream = mockStreamResponse('/sse');
        createProcessedHTML('<button id="sse" hx-get="/sse" hx-swap="innerHTML">SSE</button>');

        find('#sse').click();
        await htmx.timeout(1);

        stream.send('SSE response');
        await waitForEvent('htmx:sse:after:message');

        assertTextContentIs('#sse', 'SSE response');
        stream.close();
    });

    it('SSE message parsing with id field', async function() {
        const stream = mockStreamResponse('/parse');
        createProcessedHTML('<div id="target"></div><button hx-get="/parse" hx-target="#target">Go</button>');

        find('button').click();
        await htmx.timeout(1);

        // Send HTML with id field (no event field, so it swaps)
        stream.send('<div id="msg1">message with id</div>', null, '42');
        await waitForEvent('htmx:sse:after:message');

        assertTextContentIs('#msg1', 'message with id');
        stream.close();
    });

    it('reconnectMaxAttempts configuration works', async function() {
        let fetchCount = 0;
        fetchMock.mockResponse('GET', '/max-attempts', () => {
            fetchCount++;
            if (fetchCount === 1) {
                let ctrl;
                const body = new ReadableStream({ start(c) { ctrl = c; } });
                const response = new MockResponse(body, {
                    headers: { 'Content-Type': 'text/event-stream' }
                });
                response.body = body;
                setTimeout(() => ctrl.close(), 10);
                return response;
            }
            throw new Error('Network error');
        });

        createProcessedHTML('<button hx-get="/max-attempts" hx-config="sse.reconnect:true sse.reconnectDelay:20ms sse.reconnectMaxAttempts:2" hx-swap="innerHTML">Connect</button>');

        let reconnectAttempts = 0;
        onDoc('htmx:sse:before:connection', (e) => {
            if (e.detail.connection.attempt > 0) reconnectAttempts++;
        });

        find('button').click();
        await waitForEvent('htmx:sse:before:connection');

        await new Promise(r => setTimeout(r, 150));

        assert.equal(reconnectAttempts, 2, 'Should attempt reconnecting 2 times');
        assert.equal(fetchCount, 3, 'Should fetch 3 times total (initial + 2 retries)');
    });

    it('reconnectMaxDelay configuration caps backoff', async function() {
        let fetchCount = 0;
        fetchMock.mockResponse('GET', '/max-delay', () => {
            fetchCount++;
            if (fetchCount === 1) {
                let ctrl;
                const body = new ReadableStream({ start(c) { ctrl = c; } });
                const response = new MockResponse(body, {
                    headers: { 'Content-Type': 'text/event-stream' }
                });
                response.body = body;
                setTimeout(() => ctrl.close(), 10);
                return response;
            }
            throw new Error('Network error');
        });

        createProcessedHTML('<button hx-get="/max-delay" hx-config="sse.reconnect:true sse.reconnectDelay:20ms sse.reconnectMaxDelay:60ms sse.reconnectJitter:0" hx-swap="innerHTML">Connect</button>');

        let reconnectAttempts = [];
        onDoc('htmx:sse:before:connection', (e) => {
            if (e.detail.connection.attempt > 0) reconnectAttempts.push(e.detail.connection.attempt);
        });

        find('button').click();
        await waitForEvent('htmx:sse:before:connection');

        await new Promise(r => setTimeout(r, 350));

        assert.isAtLeast(reconnectAttempts.length, 4, 'Should have at least 4 reconnect attempts');
    });

    it('reconnectJitter randomizes reconnect delays', async function() {
        let fetchCount = 0;
        fetchMock.mockResponse('GET', '/jitter-test', () => {
            fetchCount++;
            if (fetchCount === 1) {
                let ctrl;
                const body = new ReadableStream({ start(c) { ctrl = c; } });
                const response = new MockResponse(body, {
                    headers: { 'Content-Type': 'text/event-stream' }
                });
                response.body = body;
                setTimeout(() => ctrl.close(), 10);
                return response;
            }
            throw new Error('Network error');
        });

        // Use a jitter of 0.5 (50%) and a reconnectDelay of 100ms
        createProcessedHTML('<button hx-get="/jitter-test" hx-config="sse.reconnect:true, sse.reconnectDelay:100ms, sse.reconnectJitter:0.5, sse.reconnectMaxAttempts: 5" hx-swap="innerHTML">Connect</button>');

        let reconnectAttempts = [];
        onDoc('htmx:sse:before:connection', (e) => {
            if (e.detail.connection.attempt > 0) reconnectAttempts.push(e.detail.connection.attempt);
        });

        find('button').click();
        await waitForEvent('htmx:sse:before:connection');

        // Wait for multiple reconnects
        await new Promise(r => setTimeout(r, 800));

        // Verify we have multiple reconnects (jitter affects timing but reconnects still happen)
        assert.isAtLeast(reconnectAttempts.length, 3, 'Should have at least 3 reconnect attempts');
    });

    it('connectTimeout triggers reconnect when server hangs on reconnect fetch', async function() {
        this.timeout(3000);
        let fetchCount = 0;
        fetchMock.mockResponse('GET', '/ct-hang', () => {
            fetchCount++;
            if (fetchCount === 1) {
                let ctrl;
                const body = new ReadableStream({ start(c) { ctrl = c; } });
                const response = new MockResponse(body, {
                    headers: { 'Content-Type': 'text/event-stream' }
                });
                response.body = body;
                setTimeout(() => ctrl.close(), 10);
                return response;
            }
            // Hang forever — simulates a server that accepts the TCP connection but never responds
            return new Promise(() => {});
        });

        createProcessedHTML('<button hx-get="/ct-hang" hx-config="sse.reconnect:true sse.connectTimeout:100ms sse.reconnectDelay:10ms sse.reconnectMaxAttempts:2 sse.reconnectJitter:0" hx-swap="innerHTML">Go</button>');

        let reconnectAttempts = 0;
        onDoc('htmx:sse:before:connection', (e) => {
            if (e.detail.connection.attempt > 0) reconnectAttempts++;
        });

        find('button').click();
        await waitForEvent('htmx:sse:before:connection');

        // Wait long enough for the timeout to fire and at least one reconnect attempt to start
        await new Promise(r => setTimeout(r, 400));

        assert.isAtLeast(fetchCount, 2, 'Should have re-fetched after connectTimeout');
        assert.isAtLeast(reconnectAttempts, 1, 'Should have attempted reconnect after connectTimeout');
    });

    it('connectTimeout:0 disables the timeout', async function() {
        this.timeout(3000);
        let fetchCount = 0;
        fetchMock.mockResponse('GET', '/ct-zero', () => {
            fetchCount++;
            if (fetchCount === 1) {
                let ctrl;
                const body = new ReadableStream({ start(c) { ctrl = c; } });
                const response = new MockResponse(body, {
                    headers: { 'Content-Type': 'text/event-stream' }
                });
                response.body = body;
                setTimeout(() => ctrl.close(), 10);
                return response;
            }
            // Hang forever
            return new Promise(() => {});
        });

        createProcessedHTML('<button hx-get="/ct-zero" hx-config="sse.reconnect:true sse.connectTimeout:0 sse.reconnectDelay:10ms sse.reconnectMaxAttempts:3 sse.reconnectJitter:0" hx-swap="innerHTML">Go</button>');

        find('button').click();
        await waitForEvent('htmx:sse:before:connection');

        // Wait long enough that a 100ms default timeout would have fired multiple times
        await new Promise(r => setTimeout(r, 400));

        // With timeout disabled, the hanging reconnect fetch should not have been retried
        assert.equal(fetchCount, 2, 'Should only have the initial fetch plus one hanging reconnect — no further retries');
    });

    it('explicit abort (not timeout) stops reconnection', async function() {
        this.timeout(3000);
        let fetchCount = 0;
        fetchMock.mockResponse('GET', '/ct-abort', () => {
            fetchCount++;
            if (fetchCount === 1) {
                let ctrl;
                const body = new ReadableStream({ start(c) { ctrl = c; } });
                const response = new MockResponse(body, {
                    headers: { 'Content-Type': 'text/event-stream' }
                });
                response.body = body;
                setTimeout(() => ctrl.close(), 10);
                return response;
            }
            // Hang so we can abort it manually
            return new Promise(() => {});
        });

        createProcessedHTML('<button hx-get="/ct-abort" hx-config="sse.reconnect:true sse.connectTimeout:500ms sse.reconnectDelay:10ms sse.reconnectMaxAttempts:3 sse.reconnectJitter:0" hx-swap="innerHTML">Go</button>');

        find('button').click();
        await waitForEvent('htmx:sse:before:connection');
        // Wait for the reconnect fetch to start
        await new Promise(r => setTimeout(r, 50));

        // Explicitly abort — this is a user/cleanup abort, not a timeout
        find('button')._htmx.sse.abortController.abort();
        await new Promise(r => setTimeout(r, 200));

        assert.equal(fetchCount, 2, 'Explicit abort should stop reconnection, not trigger another retry');
    });

    it('reconnectJitter of 0 disables jitter', async function() {
        let fetchCount = 0;
        fetchMock.mockResponse('GET', '/no-jitter', () => {
            fetchCount++;
            if (fetchCount === 1) {
                let ctrl;
                const body = new ReadableStream({ start(c) { ctrl = c; } });
                const response = new MockResponse(body, {
                    headers: { 'Content-Type': 'text/event-stream' }
                });
                response.body = body;
                setTimeout(() => ctrl.close(), 10);
                return response;
            }
            throw new Error('Network error');
        });

        createProcessedHTML('<button hx-get="/no-jitter" hx-config="sse.reconnect:true, sse.reconnectDelay:100ms, sse.reconnectJitter:0, sse.reconnectMaxAttempts:3" hx-swap="innerHTML">Connect</button>');

        let reconnectAttempts = [];
        onDoc('htmx:sse:before:connection', (e) => {
            if (e.detail.connection.attempt > 0) reconnectAttempts.push(e.detail.connection.attempt);
        });

        find('button').click();
        await waitForEvent('htmx:sse:before:connection');

        await new Promise(r => setTimeout(r, 450));

        assert.isAtLeast(reconnectAttempts.length, 2, 'Should have at least 2 reconnect attempts');
    });

    it('pauseOnBackground stops reconnection while tab is hidden', async function() {
        this.timeout(5000);
        const stream = mockStreamResponse('/pause-test');
        createProcessedHTML('<button hx-get="/pause-test" hx-config="sse.reconnect:true sse.pauseOnBackground:true sse.reconnectDelay:50ms sse.reconnectJitter:0" hx-swap="innerHTML">Connect</button>');

        let connectionAttempts = 0;
        onDoc('htmx:sse:before:connection', () => { connectionAttempts++; });

        find('button').click();
        await waitForEvent('htmx:sse:after:connection');
        assert.equal(connectionAttempts, 1, 'Initial connection');

        stream.send('hello');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'hello');

        // Simulate tab going hidden
        Object.defineProperty(document, 'hidden', {value: true, configurable: true});
        document.dispatchEvent(new Event('visibilitychange'));

        // Wait long enough that reconnection would have happened if not paused
        await new Promise(r => setTimeout(r, 300));

        assert.equal(connectionAttempts, 1, 'Should NOT reconnect while tab is hidden');

        // Simulate tab becoming visible again
        Object.defineProperty(document, 'hidden', {value: false, configurable: true});
        document.dispatchEvent(new Event('visibilitychange'));

        await waitForEvent('htmx:sse:after:connection', 3000);
        assert.equal(connectionAttempts, 2, 'Should reconnect when tab becomes visible');

        stream.send('world');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'world');

        stream.close();
    });

    it('pauseOnBackground does not inflate attempt counter across pause cycles', async function() {
        this.timeout(5000);
        const stream = mockStreamResponse('/pause-counter');
        createProcessedHTML('<button hx-get="/pause-counter" hx-config="sse.reconnect:true sse.pauseOnBackground:true sse.reconnectDelay:50ms sse.reconnectJitter:0" hx-swap="innerHTML">Connect</button>');

        let attempts = [];
        onDoc('htmx:sse:before:connection', (e) => {
            if (e.detail.connection.attempt > 0) {
                attempts.push(e.detail.connection.attempt);
            }
        });

        find('button').click();
        await waitForEvent('htmx:sse:after:connection');

        stream.send('msg1');
        await waitForEvent('htmx:sse:after:message');

        // First pause/resume cycle
        Object.defineProperty(document, 'hidden', {value: true, configurable: true});
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise(r => setTimeout(r, 50));
        Object.defineProperty(document, 'hidden', {value: false, configurable: true});
        document.dispatchEvent(new Event('visibilitychange'));
        await waitForEvent('htmx:sse:after:connection', 3000);

        stream.send('msg2');
        await waitForEvent('htmx:sse:after:message');

        // Second pause/resume cycle
        Object.defineProperty(document, 'hidden', {value: true, configurable: true});
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise(r => setTimeout(r, 50));
        Object.defineProperty(document, 'hidden', {value: false, configurable: true});
        document.dispatchEvent(new Event('visibilitychange'));
        await waitForEvent('htmx:sse:after:connection', 3000);

        // Both attempts should be 1 (not escalating across pause cycles)
        assert.equal(attempts.length, 2, 'Should have 2 reconnections');
        assert.equal(attempts[0], 1, 'First attempt should be 1');
        assert.equal(attempts[1], 1, 'Second attempt should also be 1 (not escalating)');

        stream.close();
    });

    it('pauseOnBackground restarts the stream when shown without a prior hide', async function() {
        this.timeout(5000);
        const stream = mockStreamResponse('/show-without-hide');
        createProcessedHTML('<button hx-get="/show-without-hide" hx-config="sse.reconnect:true sse.pauseOnBackground:true sse.reconnectDelay:50ms sse.reconnectJitter:0" hx-swap="innerHTML">Connect</button>');

        let connections = 0;
        onDoc('htmx:sse:after:connection', () => { connections++; });

        find('button').click();
        await waitForEvent('htmx:sse:after:connection');
        stream.send('hello', null, 'evt-1');
        await waitForEvent('htmx:sse:after:message');
        assert.equal(connections, 1);

        // Page is visible again, but hidden never ran, so nothing is waiting on the pause.
        document.dispatchEvent(new Event('visibilitychange'));

        const restarted = await waitForEvent('htmx:sse:after:connection', 3000);
        assert.isNotNull(restarted, 'Should open a new stream when the page is shown');
        assert.equal(connections, 2);

        const call = fetchMock.getLastCall();
        assert.equal(call.request.headers['Last-Event-ID'], 'evt-1');

        stream.send('world');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'world');
        stream.close();
    });

    it('pauseOnBackground replaces a reconnect that was in flight while hidden', async function() {
        this.timeout(5000);
        let fetchCount = 0;
        let releaseHiddenFetch;
        const hiddenFetch = new Promise(resolve => { releaseHiddenFetch = resolve; });
        const enc = new TextEncoder();
        const controllers = [];

        function streamResponse() {
            let ctrl;
            const body = new ReadableStream({ start(c) { ctrl = c; controllers.push(c); } });
            const response = new MockResponse(body, {
                headers: {'Content-Type': 'text/event-stream'}
            });
            response.body = body;
            return response;
        }

        fetchMock.mockResponse('GET', '/hidden-gap', () => {
            fetchCount++;
            if (fetchCount === 2) return hiddenFetch.then(() => streamResponse());
            return streamResponse();
        });

        createProcessedHTML('<button hx-get="/hidden-gap" hx-config="sse.reconnect:true sse.pauseOnBackground:true sse.reconnectDelay:20ms sse.reconnectJitter:0" hx-swap="innerHTML">Connect</button>');

        find('button').click();
        await waitForEvent('htmx:sse:after:connection');
        controllers[0].enqueue(enc.encode('id: evt-1\ndata: first\n\n'));
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'first');

        controllers[0].close();
        await new Promise((resolve, reject) => {
            let tries = 0;
            let timer = setInterval(() => {
                if (fetchCount >= 2) {
                    clearInterval(timer);
                    resolve();
                } else if (++tries > 50) {
                    clearInterval(timer);
                    reject(new Error('reconnect fetch did not start'));
                }
            }, 20);
        });

        // Hide lands while the reconnect fetch is in flight, so there is no reader to cancel.
        Object.defineProperty(document, 'hidden', {value: true, configurable: true});
        document.dispatchEvent(new Event('visibilitychange'));
        Object.defineProperty(document, 'hidden', {value: false, configurable: true});
        document.dispatchEvent(new Event('visibilitychange'));
        releaseHiddenFetch();

        await new Promise((resolve, reject) => {
            let tries = 0;
            let timer = setInterval(() => {
                if (fetchCount >= 3) {
                    clearInterval(timer);
                    resolve();
                } else if (++tries > 100) {
                    clearInterval(timer);
                    reject(new Error('expected a fresh stream after show, fetches=' + fetchCount));
                }
            }, 20);
        });

        const calls = fetchMock.getCalls();
        assert.equal(calls[calls.length - 1].request.headers['Last-Event-ID'], 'evt-1');

        controllers[controllers.length - 1].enqueue(enc.encode('data: second\n\n'));
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'second');
        controllers[controllers.length - 1].close();
    });

    it('cancelling an already-released reader does not produce an unhandled rejection', async function() {
        // Hand-rolled reader so the test can fire visibilitychange (→ cancel()) off the same
        // promise the extension's `await reader.read()` is waiting on, landing it deterministically
        // in the same tick the stream closes on.
        let resolveRead;
        let released = false;
        const pendingRead = new Promise(resolve => { resolveRead = resolve; });
        const reader = {
            read: () => pendingRead,
            releaseLock() { released = true; },
            cancel() {
                if (released) return Promise.reject(new TypeError('Cannot cancel a stream using a released reader'));
                released = true;
                return Promise.resolve();
            }
        };

        fetchMock.mockResponse('GET', '/reader-cancel-race', () => {
            const response = new MockResponse({getReader: () => reader}, {
                headers: {'Content-Type': 'text/event-stream'}
            });
            response.body = {getReader: () => reader};
            return response;
        });

        createProcessedHTML('<button hx-get="/reader-cancel-race" hx-config="sse.pauseOnBackground:true" hx-swap="innerHTML">Connect</button>');

        let rejections = [];
        let onRejection = e => rejections.push(e.reason);
        window.addEventListener('unhandledrejection', onRejection);

        find('button').click();
        await waitForEvent('htmx:after:sse:connection');

        pendingRead.then(() => {
            Object.defineProperty(document, 'hidden', {value: true, configurable: true});
            document.dispatchEvent(new Event('visibilitychange'));
        });
        resolveRead({done: true, value: undefined});

        await htmx.timeout(20);
        window.removeEventListener('unhandledrejection', onRejection);

        assert.deepEqual(rejections, [], 'Attempting to cancel an already-released reader must not produce an unhandled rejection');
    });

    it('custom events trigger on element and bubble', async function() {
        const stream = mockStreamResponse('/custom-events');
        createProcessedHTML('<button hx-get="/custom-events" hx-swap="innerHTML">Connect</button>');

        let customEventFired = false;
        let customEventData = null;
        let customEventId = null;

        // Listen for custom event on the button
        find('button').addEventListener('update', (e) => {
            customEventFired = true;
            customEventData = e.detail.data;
            customEventId = e.detail.id;
        });

        find('button').click();
        await htmx.timeout(1);

        stream.send('some data', 'update', 'event-123');
        await htmx.timeout(1);

        assert.isTrue(customEventFired, 'Custom event should be triggered');
        assert.equal(customEventData, 'some data', 'Event should include data');
        assert.equal(customEventId, 'event-123', 'Event should include id');

        stream.close();
    });

    it('custom events bubble to document', async function() {
        const stream = mockStreamResponse('/bubble-test');
        createProcessedHTML('<button hx-get="/bubble-test" hx-swap="innerHTML">Connect</button>');

        let documentEventFired = false;
        let eventTarget = null;

        // Listen for custom event on document
        onDoc('notification', (e) => {
            documentEventFired = true;
            eventTarget = e.target;
        });

        find('button').click();
        await htmx.timeout(1);

        stream.send('notification message', 'notification');
        await htmx.timeout(1);

        assert.isTrue(documentEventFired, 'Event should bubble to document');
        assert.equal(eventTarget, find('button'), 'Event target should be the button');

        stream.close();
    });

    it('custom events work with hx-on attribute', async function() {
        const stream = mockStreamResponse('/hx-on-test');
        createProcessedHTML('<button hx-get="/hx-on-test" hx-swap="innerHTML" hx-on:progress="this.setAttribute(\'data-progress\', event.detail.data)">Connect</button>');

        find('button').click();
        await htmx.timeout(1);

        stream.send('50%', 'progress');
        await waitForEvent('htmx:sse:after:message');

        assert.equal(find('button').getAttribute('data-progress'), '50%', 'hx-on should handle custom event');

        stream.send('100%', 'progress');
        await waitForEvent('htmx:sse:after:message');

        assert.equal(find('button').getAttribute('data-progress'), '100%', 'hx-on should handle multiple custom events');

        stream.close();
    });

    it('custom events and HTML swaps can coexist', async function() {
        const stream = mockStreamResponse('/mixed-test');
        createProcessedHTML('<button hx-get="/mixed-test" hx-swap="innerHTML">Connect</button>');

        let statusEventFired = false;

        find('button').addEventListener('status', (e) => {
            statusEventFired = true;
        });

        find('button').click();
        await htmx.timeout(1);

        // Send a custom event (should NOT swap)
        stream.send('processing', 'status');
        await waitForEvent('htmx:sse:after:message');
        assert.isTrue(statusEventFired, 'Custom event should fire');
        assertTextContentIs('button', 'Connect', 'Content should NOT be swapped for custom events');

        // Send HTML content (no event field, so it swaps normally)
        stream.send('<div>Result</div>');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'Result');

        stream.close();
    });

    it('custom events do not swap content', async function() {
        const stream = mockStreamResponse('/event-only');
        createProcessedHTML('<button hx-get="/event-only" hx-swap="innerHTML">Connect</button>');

        let notifyFired = false;
        let notifyData = null;

        find('button').addEventListener('notify', (e) => {
            notifyFired = true;
            notifyData = e.detail.data;
        });

        find('button').click();
        await htmx.timeout(1);

        // Send event - should trigger event but NOT swap
        stream.send('notification data', 'notify');
        await waitForEvent('htmx:sse:after:message');

        assert.isTrue(notifyFired, 'Custom event should fire');
        assert.equal(notifyData, 'notification data', 'Event should have data');
        assertTextContentIs('button', 'Connect', 'Content should NOT be swapped');

        stream.close();
    });

    it('only trims single space after colon', async function() {
        const stream = mockStreamResponse('/sse-whitespace');
        createProcessedHTML('<button id="ws-btn" hx-get="/sse-whitespace" hx-swap="innerHTML">Whitespace</button>');

        find('#ws-btn').click();
        await htmx.timeout(1);

        stream.send('   \ttext-with-two-leading-spaces');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('#ws-btn', '   \ttext-with-two-leading-spaces');

        stream.send('NoTrim');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('#ws-btn', 'NoTrim');

        stream.close();
    });

    it('hx-sse:connect auto-connects on load and streams', async function() {
        const stream = mockStreamResponse('/connect-test');
        createProcessedHTML('<div hx-sse:connect="/connect-test" hx-swap="innerHTML">Waiting</div>');

        await htmx.timeout(1);

        stream.send('connected!');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('div', 'connected!');

        stream.close();
    });

    it('hx-sse:connect enables reconnect by default', async function() {
        const stream = mockStreamResponse('/connect-reconnect');
        createProcessedHTML('<div hx-sse:connect="/connect-reconnect" hx-swap="innerHTML">Waiting</div>');

        await htmx.timeout(1);

        stream.send('first');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('div', 'first');

        let reconnectFired = false;
        onDoc('htmx:sse:before:connection', (e) => {
            if (e.detail.connection.attempt > 0) reconnectFired = true;
        });

        stream.close();
        await waitForEvent('htmx:sse:after:connection');

        assert.isTrue(reconnectFired, 'connect should reconnect by default');
    });

    it('hx-sse:connect with hx-trigger="load delay:100ms" delays connection', async function() {
        const stream = mockStreamResponse('/delayed');
        createProcessedHTML('<div hx-sse:connect="/delayed" hx-trigger="load delay:100ms" hx-swap="innerHTML">Waiting</div>');

        // Should NOT have connected yet
        await htmx.timeout(10);
        stream.send('too early');
        await htmx.timeout(10);
        assertTextContentIs('div', 'Waiting');

        // Wait for delay to elapse + connection
        await htmx.timeout(150);

        stream.send('delayed!');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('div', 'delayed!');

        stream.close();
    });

    it('hx-sse:connect with hx-trigger="click" connects on click', async function() {
        const stream = mockStreamResponse('/on-click');
        createProcessedHTML('<button hx-sse:connect="/on-click" hx-trigger="click" hx-swap="innerHTML">Click me</button>');

        // Should NOT have connected yet
        await htmx.timeout(10);
        assertTextContentIs('button', 'Click me');

        find('button').click();
        await htmx.timeout(1);

        stream.send('clicked!');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'clicked!');

        stream.close();
    });

    it('hx-sse:connect with hx-trigger="click once" only connects once', async function() {
        let fetchCount = 0;
        fetchMock.mockResponse('GET', '/once-test', () => {
            fetchCount++;
            let ctrl;
            const body = new ReadableStream({ start(c) { ctrl = c; } });
            const response = new MockResponse(body, {
                headers: { 'Content-Type': 'text/event-stream' }
            });
            response.body = body;
            return response;
        });

        createProcessedHTML('<button hx-sse:connect="/once-test" hx-trigger="click once" hx-swap="innerHTML">Click</button>');

        find('button').click();
        await htmx.timeout(10);
        assert.equal(fetchCount, 1, 'First click should connect');

        find('button').click();
        await htmx.timeout(10);
        assert.equal(fetchCount, 1, 'Second click should be ignored (once modifier)');
    });

    it('hx-sse:connect with hx-target swaps into correct target', async function() {
        const stream = mockStreamResponse('/targeted');
        createProcessedHTML('<div><button hx-sse:connect="/targeted" hx-target="#output">Go</button><span id="output">empty</span></div>');

        await htmx.timeout(1);

        stream.send('targeted!');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('#output', 'targeted!');

        stream.close();
    });

    it('hx-sse:connect respects hx-select', async function() {
        const stream = mockStreamResponse('/select-test');
        createProcessedHTML('<div hx-sse:connect="/select-test" hx-select=".message">Waiting</div>');

        await htmx.timeout(1);

        stream.send('<p>Ignored</p><p class="message">Selected</p>');
        await waitForEvent('htmx:sse:after:message');

        assertTextContentIs('div', 'Selected');
        assert.isUndefined(find('div > p:not(.message)'));

        stream.close();
    });

    it('hx-sse:connect respects hx-select-oob', async function() {
        const stream = mockStreamResponse('/select-oob-test');
        createProcessedHTML('<div id="stream" hx-sse:connect="/select-oob-test" hx-select-oob="#status">Waiting</div><div id="status">Offline</div>');

        await htmx.timeout(1);

        stream.send('<p>Message</p><div id="status">Online</div>');
        await waitForEvent('htmx:sse:after:message');

        assertTextContentIs('#stream', 'Message');
        assertTextContentIs('#status', 'Online');

        stream.close();
    });

    it('hx-sse:connect respects hx-swap style', async function() {
        const stream = mockStreamResponse('/append-test');
        createProcessedHTML('<div hx-sse:connect="/append-test" hx-swap="beforeend">start</div>');

        await htmx.timeout(1);

        stream.send('<span>1</span>');
        await waitForEvent('htmx:sse:after:message');
        stream.send('<span>2</span>');
        await waitForEvent('htmx:sse:after:message');

        assertTextContentIs('div', 'start12');

        stream.close();
    });

    it('named SSE event on parent does NOT trigger child hx-trigger without from:', async function() {
        const stream = mockStreamResponse('/bubble-down');
        mockResponse('GET', '/child-refresh', 'Refreshed!');
        createProcessedHTML('<div hx-sse:connect="/bubble-down"><div id="child" hx-get="/child-refresh" hx-trigger="update" hx-swap="innerHTML">Original</div></div>');

        await htmx.timeout(1);

        stream.send('payload', 'update');
        await waitForEvent('htmx:sse:after:message');
        await htmx.timeout(50);

        // Event dispatches on parent, bubbles UP — child doesn't see it
        assertTextContentIs('#child', 'Original');

        stream.close();
    });

    it('named SSE event triggers child with hx-trigger="... from:body"', async function() {
        const stream = mockStreamResponse('/bubble-from');
        mockResponse('GET', '/child-action', 'Updated!');
        createProcessedHTML('<div hx-sse:connect="/bubble-from"><div id="child" hx-get="/child-action" hx-trigger="update from:body" hx-swap="innerHTML">Original</div></div>');

        await htmx.timeout(1);

        stream.send('payload', 'update');
        await waitForEvent('htmx:sse:after:message');
        await forRequest();

        assertTextContentIs('#child', 'Updated!');

        stream.close();
    });

    it('htmx:sse:error fires on stream errors', async function() {
        let fetchCount = 0;
        let connection;
        fetchMock.mockResponse('GET', '/error-test', () => {
            fetchCount++;
            if (fetchCount === 1) {
                let ctrl;
                const body = new ReadableStream({
                    start(c) { ctrl = c; },
                });
                const response = new MockResponse(body, {
                    headers: { 'Content-Type': 'text/event-stream' }
                });
                response.body = body;
                // Trigger an error on the stream
                setTimeout(() => ctrl.error(new Error('stream broken')), 20);
                return response;
            }
            throw new Error('Network error');
        });

        createProcessedHTML('<button hx-get="/error-test" hx-swap="innerHTML">Go</button>');

        let errorFired = false;
        let errorDetail = null;
        onDoc('htmx:sse:before:connection', (e) => {
            connection = e.detail.connection;
        });
        onDoc('htmx:sse:error', (e) => {
            errorFired = true;
            errorDetail = e.detail;
        });

        find('button').click();
        await new Promise(r => setTimeout(r, 100));

        assert.isTrue(errorFired, 'htmx:sse:error should fire on stream error');
        assert.isNotNull(errorDetail.error, 'Error detail should contain error object');
        assert.strictEqual(errorDetail.connection, connection);
    });

    it('htmx:sse:error fires on non-2xx reconnect response', async function() {
        this.timeout(5000);
        let fetchCount = 0;
        let connection;
        fetchMock.mockResponse('GET', '/status-error', () => {
            fetchCount++;
            if (fetchCount === 1) {
                let ctrl;
                const body = new ReadableStream({ start(c) { ctrl = c; } });
                const response = new MockResponse(body, {
                    headers: { 'Content-Type': 'text/event-stream' }
                });
                response.body = body;
                setTimeout(() => ctrl.close(), 10);
                return response;
            }
            // Return a 500 on reconnect
            const body = new ReadableStream({ start(c) { c.close(); } });
            const response = new MockResponse(body, {
                status: 500,
                headers: { 'Content-Type': 'text/event-stream' }
            });
            response.body = body;
            response.ok = false;
            return response;
        });

        createProcessedHTML('<button hx-get="/status-error" hx-config="sse.reconnect:true sse.reconnectDelay:20ms sse.reconnectMaxAttempts:1" hx-swap="innerHTML">Go</button>');

        let errorFired = false;
        let errorDetail = null;
        onDoc('htmx:sse:before:connection', (e) => {
            connection = e.detail.connection;
        });
        onDoc('htmx:sse:error', (e) => {
            errorFired = true;
            errorDetail = e.detail;
        });

        find('button').click();
        await new Promise(r => setTimeout(r, 200));

        assert.isTrue(errorFired, 'htmx:sse:error should fire for non-2xx reconnect');
        assert.equal(errorDetail.status, 500, 'Error detail should include status code');
        assert.strictEqual(errorDetail.connection, connection);
    });

    it('htmx:sse:before:message cancellation prevents swap', async function() {
        const stream = mockStreamResponse('/cancel-msg');
        createProcessedHTML('<button hx-get="/cancel-msg" hx-swap="innerHTML">Original</button>');

        onDoc('htmx:sse:before:message', (e) => {
            if (e.detail.message.data === 'skip me') {
                e.detail.cancelled = true;
            }
        });

        find('button').click();
        await htmx.timeout(1);

        stream.send('skip me');
        await htmx.timeout(50);
        assertTextContentIs('button', 'Original', 'Cancelled message should not swap');

        stream.send('keep me');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'keep me', 'Non-cancelled message should swap');

        stream.close();
    });

    it('htmx:sse:before:message waits for async work', async function() {
        const stream = mockStreamResponse('/wait-msg');
        createProcessedHTML('<button hx-get="/wait-msg" hx-swap="innerHTML">Original</button>');

        onDoc('htmx:sse:before:message', event => {
            event.detail.waitUntil(htmx.timeout(20).then(() => {
                event.detail.message.data = 'Changed';
            }));
        });

        find('button').click();
        await htmx.timeout(1);

        stream.send('Ignored');
        await htmx.timeout(5);
        assertTextContentIs('button', 'Original');

        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'Changed');

        stream.close();
    });

    it('processes messages in arrival order while waiting', async function() {
        const stream = mockStreamResponse('/ordered-msg');
        createProcessedHTML('<button hx-get="/ordered-msg" hx-swap="innerHTML">Original</button>');
        let messages = [];

        onDoc('htmx:sse:before:message', event => {
            if (event.detail.message.data === 'first') event.detail.waitUntil(htmx.timeout(20));
        });
        onDoc('htmx:sse:after:message', event => messages.push(event.detail.message.data));

        find('button').click();
        await htmx.timeout(1);

        stream.send('first');
        stream.send('second');
        await htmx.timeout(40);

        assert.deepEqual(messages, ['first', 'second']);
        assertTextContentIs('button', 'second');

        stream.close();
    });

    it('reconnects after waitUntil rejects', async function() {
        const stream = mockStreamResponse('/rejected-work');
        createProcessedHTML('<button hx-get="/rejected-work" hx-config="sse.reconnect:true sse.reconnectDelay:1ms" hx-swap="innerHTML">Original</button>');
        let reject = true;

        onDoc('htmx:sse:before:message', event => {
            if (reject) {
                reject = false;
                event.detail.waitUntil(Promise.reject(new Error('message failed')));
            }
        });

        find('button').click();
        await htmx.timeout(1);

        let error = waitForEvent('htmx:sse:error');
        let reconnected = waitForEvent('htmx:sse:after:connection');
        stream.send('Rejected');
        assert.isNotNull(await error);
        assert.isNotNull(await reconnected);

        stream.send('Recovered');
        assert.isNotNull(await waitForEvent('htmx:sse:after:message'));
        assertTextContentIs('button', 'Recovered');

        stream.close();
    });

    it('htmx:sse:before:message cancellation via preventDefault', async function() {
        const stream = mockStreamResponse('/cancel-prevent');
        createProcessedHTML('<button hx-get="/cancel-prevent" hx-swap="innerHTML">Original</button>');

        onDoc('htmx:sse:before:message', (e) => {
            if (e.detail.message.data === 'blocked') {
                e.preventDefault();
            }
        });

        find('button').click();
        await htmx.timeout(1);

        stream.send('blocked');
        await htmx.timeout(50);
        assertTextContentIs('button', 'Original', 'preventDefault should skip message');

        stream.send('allowed');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'allowed');

        stream.close();
    });

    it('hx-sse:close does not produce an unhandled AbortError rejection (server keeps stream open)', async function() {
        // Regression: #4078 - server leaves response open after sending close event
        const stream = mockStreamResponse('/close-abort-open');
        createProcessedHTML('<div hx-sse:connect="/close-abort-open" hx-sse:close="done" hx-swap="innerHTML">Waiting</div>');

        await htmx.timeout(1);

        let rejections = [];
        let onRejection = e => rejections.push(e.reason);
        window.addEventListener('unhandledrejection', onRejection);

        stream.send('goodbye', 'done'); // server keeps stream open — does NOT call stream.close()
        await waitForEvent('htmx:sse:close');
        await htmx.timeout(20);

        window.removeEventListener('unhandledrejection', onRejection);
        assert.deepEqual(rejections, [], 'hx-sse:close should not produce an unhandled AbortError when server keeps stream open');
    });

    it('hx-sse:close does not produce an unhandled AbortError rejection (server closes stream simultaneously)', async function() {
        // Regression: #4078 - server closes the response at the same time as sending the close event
        const stream = mockStreamResponse('/close-abort-closed');
        createProcessedHTML('<div hx-sse:connect="/close-abort-closed" hx-sse:close="done" hx-swap="innerHTML">Waiting</div>');

        await htmx.timeout(1);

        let rejections = [];
        let onRejection = e => rejections.push(e.reason);
        window.addEventListener('unhandledrejection', onRejection);

        stream.send('goodbye', 'done');
        stream.close(); // server closes immediately after
        await waitForEvent('htmx:sse:close');
        await htmx.timeout(20);

        window.removeEventListener('unhandledrejection', onRejection);
        assert.deepEqual(rejections, [], 'hx-sse:close should not produce an unhandled AbortError when server closes stream simultaneously');
    });

    it('hx-sse:close closes connection on matching event', async function() {
        const stream = mockStreamResponse('/close-test');
        createProcessedHTML('<div hx-sse:connect="/close-test" hx-sse:close="done" hx-swap="innerHTML">Waiting</div>');

        await htmx.timeout(1);

        stream.send('message 1');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('div', 'message 1');

        let closeFired = false;
        let closeReason = null;
        onDoc('htmx:sse:close', (e) => {
            closeFired = true;
            closeReason = e.detail.reason;
        });

        // Send the close event
        stream.send('goodbye', 'done');
        await waitForEvent('htmx:sse:close');

        assert.isTrue(closeFired, 'htmx:sse:close should fire');
        assert.equal(closeReason, 'message', 'Close reason should be "message"');

        // Verify no reconnection occurs
        let reconnectFired = false;
        onDoc('htmx:sse:before:connection', (e) => {
            if (e.detail.connection.attempt > 0) reconnectFired = true;
        });

        await htmx.timeout(100);
        assert.isFalse(reconnectFired, 'Should NOT attempt reconnect after hx-sse:close');
    });

    it('hx-sse:close closes connection on matching event with no data', async function() {
        const stream = mockStreamResponse('/close-nodata');
        createProcessedHTML('<div hx-sse:connect="/close-nodata" hx-sse:close="done" hx-swap="innerHTML">Waiting</div>');

        await htmx.timeout(1);

        stream.send('message 1');
        await waitForEvent('htmx:sse:after:message');

        let closeFired = false;
        let beforeMessageFired = false;
        let afterMessageFired = false;
        onDoc('htmx:sse:close', (e) => { closeFired = true; });
        onDoc('htmx:sse:before:message', (e) => { if (e.detail.message.event === 'done') beforeMessageFired = true; });
        onDoc('htmx:sse:after:message', (e) => { if (e.detail.message.event === 'done') afterMessageFired = true; });

        stream.sendRaw('event: done\n\n');
        await waitForEvent('htmx:sse:close');

        assert.isTrue(closeFired);
        assert.isTrue(beforeMessageFired, 'htmx:sse:before:message should fire for data-less named event');
        assert.isTrue(afterMessageFired, 'htmx:sse:after:message should fire for data-less named event');
    });

    it('hx-sse:close does not close on non-matching events', async function() {
        const stream = mockStreamResponse('/close-nomatch');
        createProcessedHTML('<div hx-sse:connect="/close-nomatch" hx-sse:close="done" hx-swap="innerHTML">Waiting</div>');

        await htmx.timeout(1);

        let closeFired = false;
        onDoc('htmx:sse:close', () => { closeFired = true; });

        // Send a different named event — should NOT close
        stream.send('status update', 'status');
        await waitForEvent('htmx:sse:after:message');

        assert.isFalse(closeFired, 'Should NOT close on non-matching event');

        // Regular messages should still swap
        stream.send('content');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('div', 'content');

        stream.close();
    });

    it('htmx:sse:close fires with "ended" reason when stream ends naturally', async function() {
        let ctrl;
        fetchMock.mockResponse('GET', '/end-test', () => {
            const body = new ReadableStream({ start(c) { ctrl = c; } });
            const response = new MockResponse(body, {
                headers: { 'Content-Type': 'text/event-stream' }
            });
            response.body = body;
            return response;
        });

        createProcessedHTML('<button hx-get="/end-test" hx-swap="innerHTML">Go</button>');

        let closeReason = null;
        onDoc('htmx:sse:close', (e) => { closeReason = e.detail.reason; });

        find('button').click();
        await htmx.timeout(1);

        // Close the stream (no reconnect configured)
        ctrl.close();
        await waitForEvent('htmx:sse:close');

        assert.equal(closeReason, 'ended', 'Close reason should be "ended"');
    });

    it('pauseOnBackground reconnect sends Last-Event-ID for message replay', async function() {
        this.timeout(5000);
        const enc = new TextEncoder();
        const controllers = [];

        // All notifications the "server" knows about
        const allMessages = [
            {id: 'n-1', data: '<p>Notification 1</p>'},
            {id: 'n-2', data: '<p>Notification 2</p>'},
            {id: 'n-3', data: '<p>Notification 3</p>'}
        ];

        // Simulate a server that replays missed messages using Last-Event-ID
        fetchMock.mockResponse('GET', '/notifications', () => {
            let ctrl;
            const body = new ReadableStream({ start(c) { ctrl = c; controllers.push(c); } });
            const response = new MockResponse(body, {
                headers: { 'Content-Type': 'text/event-stream' }
            });
            response.body = body;

            // On reconnect, check Last-Event-ID and replay missed messages
            if (controllers.length > 1) {
                const calls = fetchMock.getCalls();
                const lastId = calls[calls.length - 1].request.headers?.['Last-Event-ID'];
                if (lastId) {
                    let start = allMessages.findIndex(m => m.id === lastId) + 1;
                    for (let i = start; i < allMessages.length; i++) {
                        ctrl.enqueue(enc.encode(`id: ${allMessages[i].id}\ndata: ${allMessages[i].data}\n\n`));
                    }
                }
            }
            return response;
        });

        createProcessedHTML('<button hx-get="/notifications" hx-target="#output" hx-config="sse.reconnect:true sse.pauseOnBackground:true sse.reconnectDelay:50ms sse.reconnectJitter:0" hx-swap="beforeend">Connect</button><div id="output"></div>');

        find('button').click();
        await waitForEvent('htmx:sse:after:connection');

        // Server sends first 2 notifications
        controllers[0].enqueue(enc.encode('id: n-1\ndata: <p>Notification 1</p>\n\n'));
        await waitForEvent('htmx:sse:after:message');
        controllers[0].enqueue(enc.encode('id: n-2\ndata: <p>Notification 2</p>\n\n'));
        await waitForEvent('htmx:sse:after:message');

        assert.include(find('#output').innerHTML, 'Notification 1');
        assert.include(find('#output').innerHTML, 'Notification 2');

        // Tab goes to background (n-3 exists on the server but client never received it)
        Object.defineProperty(document, 'hidden', {value: true, configurable: true});
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise(r => setTimeout(r, 50));

        // Tab comes back — extension reconnects with Last-Event-ID: n-2
        Object.defineProperty(document, 'hidden', {value: false, configurable: true});
        document.dispatchEvent(new Event('visibilitychange'));
        await waitForEvent('htmx:sse:after:connection', 3000);

        // Verify Last-Event-ID header was sent
        const reconnectCall = fetchMock.getCalls()[fetchMock.getCalls().length - 1];
        assert.equal(reconnectCall.request.headers['Last-Event-ID'], 'n-2', 'Should send Last-Event-ID of last received message');

        // Server replayed n-3 on reconnect — verify it was swapped in
        await waitForEvent('htmx:sse:after:message', 1000);
        assert.include(find('#output').innerHTML, 'Notification 3', 'Missed notification should be replayed on reconnect');

        controllers[controllers.length - 1].close();
    });

    it('server retry field updates reconnect delay', async function() {
        this.timeout(5000);
        const stream = mockStreamResponse('/retry-test');
        createProcessedHTML('<button hx-get="/retry-test" hx-config="sse.reconnect:true sse.reconnectDelay:50ms sse.reconnectMaxAttempts:2 sse.reconnectJitter:0" hx-swap="innerHTML">Go</button>');

        let reconnected = false;
        onDoc('htmx:sse:before:connection', (e) => {
            if (e.detail.connection.attempt > 0) reconnected = true;
        });

        find('button').click();
        await htmx.timeout(1);

        // Send a message with retry field set to 200ms
        stream.sendRaw('retry: 200\ndata: hello\n\n');
        await waitForEvent('htmx:sse:after:message');

        stream.close();
        await waitForEvent('htmx:sse:after:connection', 5000);

        // Server retry field should be respected (reconnection happens)
        assert.isTrue(reconnected, 'Should reconnect using server-provided retry delay');

        stream.close();
    });

    it('sends Accept: text/html, text/event-stream header on every request', async function() {
        const stream = mockStreamResponse('/accept-header-test');
        createProcessedHTML('<button hx-get="/accept-header-test" hx-swap="innerHTML">Go</button>');

        find('button').click();
        await htmx.timeout(1);

        assert.equal(fetchMock.getLastCall().request.headers['Accept'], 'text/html, text/event-stream');

        stream.close();
    });

    it('preserves existing Accept values', async function() {
        const stream = mockStreamResponse('/accept-header-existing');
        createProcessedHTML('<button hx-get="/accept-header-existing" hx-headers=\'"Accept":"text/html, multipart/mixed"\'>Go</button>');

        find('button').click();
        await htmx.timeout(1);

        assert.equal(
            fetchMock.getLastCall().request.headers.Accept,
            'text/html, multipart/mixed, text/event-stream'
        );

        stream.close();
    });

    it('oob-only SSE message does not blank main target by default', async function() {
        const stream = mockStreamResponse('/oob-only');
        createProcessedHTML('<div id="target" hx-sse:connect="/oob-only" hx-swap="innerHTML">Original</div><div id="oob">OOB</div>');

        await htmx.timeout(1);

        stream.send('<div id="oob" hx-swap-oob="true">Updated</div>');
        await waitForEvent('htmx:sse:after:message');

        assertTextContentIs('#target', 'Original');
        assertTextContentIs('#oob', 'Updated');

        stream.close();
    });

    it('oob-only SSE message blanks main target when swapEmpty:true explicitly set', async function() {
        const stream = mockStreamResponse('/oob-empty-true');
        createProcessedHTML('<div id="target" hx-sse:connect="/oob-empty-true" hx-swap="innerHTML swapEmpty:true">Original</div><div id="oob">OOB</div>');

        await htmx.timeout(1);

        stream.send('<div id="oob" hx-swap-oob="true">Updated</div>');
        await waitForEvent('htmx:sse:after:message');

        assertTextContentIs('#target', '');
        assertTextContentIs('#oob', 'Updated');

        stream.close();
    });

    it('SSE message with real content alongside oob still swaps main target', async function() {
        const stream = mockStreamResponse('/oob-with-content');
        createProcessedHTML('<div id="target" hx-sse:connect="/oob-with-content" hx-swap="innerHTML">Original</div><div id="oob">OOB</div>');

        await htmx.timeout(1);

        stream.send('<div>New Content</div><div id="oob" hx-swap-oob="true">Updated</div>');
        await waitForEvent('htmx:sse:after:message');

        assertTextContentIs('#oob', 'Updated');
        find('#target').innerText.trim().should.equal('New Content');

        stream.close();
    });

    it('cleanup aborts the initial connection fetch when element is swapped out', async function() {
        const stream = mockStreamResponse('/abort-initial');
        mockResponse('GET', '/replace', '<div id="replacement">Replaced</div>');
        
        createProcessedHTML('<div id="container" hx-get="/replace" hx-trigger="click" hx-swap="innerHTML"><div id="sse" hx-sse:connect="/abort-initial" hx-swap="innerHTML">Waiting</div></div>');

        await htmx.timeout(1);

        stream.send('connected');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('#sse', 'connected');

        // Grab the connection before cleanup
        let connection = find('#sse')._htmx.sse;
        assert.isNotNull(connection.abortController, 'Initial connection should have abortController');
        assert.isNotNull(connection.abortController.signal, 'abortController should have signal');
        assert.isFalse(connection.abortController.signal.aborted, 'Signal should not be aborted yet');

        let closeFired = false;
        onDoc('htmx:sse:close', () => { closeFired = true; });

        // Trigger htmx swap which should call htmx_before_cleanup on the SSE element
        find('#container').click();
        await forRequest();

        assertTextContentIs('#container', 'Replaced');
        assert.isTrue(closeFired, 'htmx:sse:close should fire');
        assert.isTrue(connection.abortController.signal.aborted, 'Cleanup should abort the initial connection');
    });

    // ========================================
    // releaseOn / hx:release tests
    // ========================================

    it('releases when stream closes by default (releaseOn:end)', async function() {
        const stream = mockStreamResponse('/default-release');
        createProcessedHTML('<button hx-get="/default-release" hx-swap="innerHTML" hx-indicator="#spinner">Go</button><div id="spinner" class="htmx-indicator">Loading...</div>');

        find('button').click();
        await htmx.timeout(1);

        stream.send('first message');
        await waitForEvent('htmx:sse:after:message');
        await htmx.timeout(10);

        // Indicator should still be visible (default is releaseOn:end)
        assert.isTrue(find('#spinner').classList.contains('htmx-request'), 'Indicator should stay visible during streaming');

        stream.send('second message');
        await waitForEvent('htmx:sse:after:message');
        await htmx.timeout(10);

        // Still visible
        assert.isTrue(find('#spinner').classList.contains('htmx-request'), 'Indicator should stay visible after multiple messages');

        stream.close();
        await waitForEvent('htmx:sse:close');
        await htmx.timeout(10);

        // Now hidden
        assert.isFalse(find('#spinner').classList.contains('htmx-request'), 'Indicator should hide when stream closes');
    });

    it('releaseOn:first releases after first message', async function() {
        const stream = mockStreamResponse('/first-release');
        createProcessedHTML('<button hx-get="/first-release" hx-config="sse.releaseOn:first" hx-swap="innerHTML" hx-indicator="#spinner">Go</button><div id="spinner" class="htmx-indicator">Loading...</div>');

        find('button').click();
        await htmx.timeout(1);

        // Indicator should be visible before first message
        assert.isTrue(find('#spinner').classList.contains('htmx-request'), 'Indicator should be visible initially');

        stream.send('first message');
        await waitForEvent('htmx:sse:after:message');
        await htmx.timeout(10);

        // Indicator should be hidden after first message
        assert.isFalse(find('#spinner').classList.contains('htmx-request'), 'Indicator should hide after first message with releaseOn:first');

        // Subsequent messages still work (background streaming)
        stream.send('second message');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'second message');

        stream.close();
    });

    it('hx:release event triggers early release', async function() {
        const stream = mockStreamResponse('/release-test');
        createProcessedHTML('<button hx-get="/release-test" hx-config="sse.releaseOn:end" hx-swap="innerHTML" hx-indicator="#spinner">Go</button><div id="spinner" class="htmx-indicator">Loading...</div>');

        find('button').click();
        await htmx.timeout(1);

        // Indicator should be visible
        assert.isTrue(find('#spinner').classList.contains('htmx-request'), 'Indicator should be visible initially');

        stream.send('Still streaming...');
        await waitForEvent('htmx:sse:after:message');
        await htmx.timeout(10);

        // Indicator should still be visible (releaseOn:end)
        assert.isTrue(find('#spinner').classList.contains('htmx-request'), 'Indicator should stay visible with releaseOn:end');

        // Send hx:release event to trigger early release
        stream.send('', 'hx:release');
        await waitForEvent('htmx:sse:after:message');
        await htmx.timeout(10);

        // Indicator should be hidden after hx:release
        assert.isFalse(find('#spinner').classList.contains('htmx-request'), 'Indicator should hide after hx:release');

        // But streaming should continue
        stream.send('More content');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'More content');

        stream.close();
    });

    it('releaseOn:immediate releases right away for hx-sse:connect', async function() {
        const stream = mockStreamResponse('/immediate-test');
        createProcessedHTML('<div hx-sse:connect="/immediate-test" hx-swap="innerHTML" hx-indicator="#spinner">Waiting</div><div id="spinner" class="htmx-indicator">Loading...</div>');

        await htmx.timeout(10);

        // Indicator should already be hidden (immediate release)
        assert.isFalse(find('#spinner').classList.contains('htmx-request'), 'Indicator should hide immediately for hx-sse:connect');

        // But streaming should work
        stream.send('content');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('div', 'content');

        stream.close();
    });


    it('multiple hx:release events are idempotent', async function() {
        const stream = mockStreamResponse('/multi-release');
        createProcessedHTML('<button hx-get="/multi-release" hx-config="sse.releaseOn:end" hx-swap="innerHTML">Go</button>');

        find('button').click();
        await htmx.timeout(1);

        stream.send('content');
        await waitForEvent('htmx:sse:after:message');

        // Send multiple hx:release events - should not cause errors
        stream.send('', 'hx:release');
        await waitForEvent('htmx:sse:after:message');
        stream.send('', 'hx:release');
        await waitForEvent('htmx:sse:after:message');
        stream.send('', 'hx:release');
        await waitForEvent('htmx:sse:after:message');

        // Streaming should still work
        stream.send('more content');
        await waitForEvent('htmx:sse:after:message');
        assertTextContentIs('button', 'more content');

        stream.close();
    });
});
