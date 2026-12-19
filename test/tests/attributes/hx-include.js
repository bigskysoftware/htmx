describe('hx-include attribute', function() {

    beforeEach(() => {
        setupTest(this.currentTest)
    })

    afterEach(() => {
        cleanupTest(this.currentTest)
    })

    it('By default an input includes itself', async function () {
        mockResponse('POST', '/include', "Clicked!")
        createProcessedHTML('<div hx-target="this"><input hx-post="/include" hx-trigger="click" id="i1" name="i1" value="test"/></div>')
        find("#i1").click()
        await forRequest()
        fetchMock.calls[0].request.body.get("i1").should.equal("test");
    })

    it('checked checkbox via hx-include is sent', async function () {
        mockResponse('GET', '/include', "OK")
        createProcessedHTML('<input type="checkbox" id="cb" name="notify" checked><button id="btn" hx-get="/include" hx-include="#cb">Go</button>')
        find('#btn').click()
        await forRequest()
        new URL(fetchMock.calls[0].url, location.href).searchParams.get('notify').should.equal('on')
    })

    it('unchecked checkbox via hx-include is not sent', async function () {
        mockResponse('GET', '/include', "OK")
        createProcessedHTML('<input type="checkbox" id="cb" name="notify"><button id="btn" hx-get="/include" hx-include="#cb">Go</button>')
        find('#btn').click()
        await forRequest()
        assert.equal(new URL(fetchMock.calls[0].url, location.href).searchParams.get('notify'), null)
    })

    it('button children inside hx-include container are not sent', async function () {
        mockResponse('GET', '/include', "OK")
        createProcessedHTML('<div id="container"><input name="i1" value="yes"><button name="btn" value="no">Click</button></div><button id="trigger" hx-get="/include" hx-include="#container">Go</button>')
        find('#trigger').click()
        await forRequest()
        let params = new URL(fetchMock.calls[0].url, location.href).searchParams;
        params.get('i1').should.equal('yes');
        assert.equal(params.get('btn'), null);
    })

    it('includes the native form data when hx-include selects a form for GET', async function () {
        customElements.define('include-date-range', class extends HTMLElement {
            static formAssociated = true;

            constructor() {
                super();
                let data = new FormData();
                data.append('date', 'start');
                data.append('date', 'end');
                this.attachInternals().setFormValue(data);
            }
        });
        mockResponse('GET', '/include', 'OK');
        createProcessedHTML(
            '<form id="f"><input name="query" value="hello"><include-date-range></include-date-range>' +
            '<span name="icon"></span><button type="button" id="btn" hx-get="/include" hx-include="closest form">Go</button></form>'
        );
        let expected = [...new FormData(find('#f'))];
        find('#btn').click();
        await forRequest();
        let params = new URL(fetchMock.calls[0].url, location.href).searchParams;
        assert.deepEqual([...params], expected);
    })

    it('does not collect the enclosing form twice when hx-include selects it for POST', async function () {
        mockResponse('POST', '/include', 'OK');
        createProcessedHTML(
            '<form id="f"><input name="query" value="hello"><span name="icon"></span>' +
            '<button id="btn" hx-post="/include" hx-include="closest form" name="intent" value="search">Go</button></form>'
        );
        find('#btn').click();
        await forRequest();
        assert.deepEqual([...fetchMock.calls[0].request.body], [['query', 'hello'], ['intent', 'search']]);
    })

    it('does not duplicate controls also selected individually when including a form', async function () {
        mockResponse('GET', '/include', 'OK');
        createProcessedHTML(
            '<form id="f"><input id="extra" name="item" value="inside"></form>' +
            '<input id="trigger" form="f" name="item" value="outside" hx-get="/include" hx-trigger="click" hx-include="#extra, #f">'
        );
        find('#trigger').click();
        await forRequest();
        let params = new URL(fetchMock.calls[0].url, location.href).searchParams;
        assert.deepEqual(params.getAll('item'), ['inside', 'outside']);
    })

    it('custom element with checked=true via hx-include sends value', async function () {
        mockResponse('GET', '/include', "OK")
        createProcessedHTML('<div id="container"></div><button id="btn" hx-get="/include" hx-include="#container">Go</button>')
        let el = document.createElement('my-toggle');
        el.setAttribute('name', 'toggle');
        Object.defineProperty(el, 'checked', { value: true, configurable: true });
        Object.defineProperty(el, 'value', { value: 'on', configurable: true });
        find('#container').appendChild(el);
        find('#btn').click()
        await forRequest()
        new URL(fetchMock.calls[0].url, location.href).searchParams.get('toggle').should.equal('on');
    })

    it('custom element with checked=false via hx-include is not sent', async function () {
        mockResponse('GET', '/include', "OK")
        createProcessedHTML('<div id="container"></div><button id="btn" hx-get="/include" hx-include="#container">Go</button>')
        let el = document.createElement('my-toggle');
        el.setAttribute('name', 'toggle');
        Object.defineProperty(el, 'checked', { value: false, configurable: true });
        Object.defineProperty(el, 'value', { value: 'on', configurable: true });
        find('#container').appendChild(el);
        find('#btn').click()
        await forRequest()
        assert.equal(new URL(fetchMock.calls[0].url, location.href).searchParams.get('toggle'), null);
    })

    it('custom element with name and value inside hx-include container is sent', async function () {
        mockResponse('GET', '/include', "OK")
        createProcessedHTML('<div id="container"></div><button id="btn" hx-get="/include" hx-include="#container">Go</button>')
        let el = document.createElement('my-input');
        el.setAttribute('name', 'custom');
        Object.defineProperty(el, 'value', { value: 'hello', configurable: true });
        find('#container').appendChild(el);
        find('#btn').click()
        await forRequest()
        new URL(fetchMock.calls[0].url, location.href).searchParams.get('custom').should.equal('hello');
    })


    it('non-GET includes closest form', async function () {
        mockResponse('POST', '/include', "Dummy")
        createProcessedHTML('<form hx-target="this"><div id="d1" hx-post="/include"></div><input name="i1" value="test"/></form>')
        find('#d1').click()
        await forRequest()
        fetchMock.calls[0].request.body.get("i1").should.equal("test");
    })

    it('Single input not included twice when in form', async function () {
        mockResponse('POST', '/include', "Dummy")
        createProcessedHTML('<form hx-target="this"><input hx-post="/include" hx-trigger="click" id="i1" name="i1" value="test"/></form>')
        find('#i1').click()
        await forRequest()
        fetchMock.calls[0].request.body.getAll("i1").length.should.equal(1);
    })

    // it('non-GET includes closest form and overrides values included that exist outside the form', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     var div = make('<div hx-include="*" hx-target="this">' +
    //         '<input name="i1" value="before"/>' +
    //         '<form><div id="d1" hx-post="/include"></div><input name="i1" value="test"/></form>' +
    //         '<input name="i1" value="after"/>')
    //     var input = byId('d1')
    //     input.click()
    //     this.server.respond()
    //     div.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('GET does not include closest form by default', function() {
    //     this.server.respondWith('GET', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         should.equal(params.i1, undefined)
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     var div = make('<form hx-target="this"><div id="d1" hx-get="/include"></div><input name="i1" value="test"/></form>')
    //     var input = byId('d1')
    //     input.click()
    //     this.server.respond()
    //     div.innerHTML.should.equal('Clicked!')
    // })
    //

    //
    // it('Two inputs are included twice when they have the same name', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.deep.equal(['test', 'test2'])
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     var div = make('<div hx-include="*" hx-target="this">' +
    //         '<input hx-post="/include" hx-trigger="click" id="i1" name="i1" value="test"/>' +
    //         '<input name="i1" value="test2"/>' +
    //         '</div>')
    //     var input = byId('i1')
    //     input.click()
    //     this.server.respond()
    //     div.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('Two inputs are included twice when in form when they have the same name', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.deep.equal(['test', 'test2'])
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     var div = make('<form hx-target="this">' +
    //         '<input hx-post="/include" hx-trigger="click" id="i1" name="i1" value="test"/>' +
    //         '<input name="i1" value="test2"/>' +
    //         '</form>')
    //     var input = byId('i1')
    //     input.click()
    //     this.server.respond()
    //     div.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('Input not included twice when it explicitly refers to parent form', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     var div = make('<form id="f1" hx-target="this">' +
    //         '<input hx-include="#f1" hx-post="/include" hx-trigger="click" id="i1" name="i1" value="test"/>' +
    //         '</form>')
    //     var input = byId('i1')
    //     input.click()
    //     this.server.respond()
    //     div.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('Input can be referred to externally', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<input id="i1" name="i1" value="test"/>')
    //     var div = make('<div hx-post="/include" hx-include="#i1"></div>')
    //     div.click()
    //     this.server.respond()
    //     div.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('Input can be referred to externally and then via a form then it will only be included once', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<form id="f1"><input id="i1" name="i1" value="test"/></form>')
    //     var div = make('<div hx-post="/include" hx-include="previous #i1,#f1"></div>')
    //     div.click()
    //     this.server.respond()
    //     div.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('checkbox can be referred to externally', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('on')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<input id="i1" name="i1" type="checkbox" checked/>')
    //     var div = make('<div hx-post="/include" hx-include="#i1"></div>')
    //     div.click()
    //     this.server.respond()
    //     div.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('files input can be referred to externally', function() {
    //     // This test is just to make loc coverage complete and does not test that real file values are sent
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<input id="i1" name="i1" type="file" multiple/>')
    //     var div = make('<div hx-post="/include" hx-include="#i1"></div>')
    //     div.click()
    //     this.server.respond()
    //     div.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('properly handles multiple select input referred to externally', function() {
    //     var values
    //     this.server.respondWith('Post', '/include', function(xhr) {
    //         values = getParameters(xhr)
    //         xhr.respond(204, {}, '')
    //     })
    //     make('<select id="multiSelect" name="multiSelect" multiple="multiple">' +
    //         '<option id="m1" value="m1">m1</option>' +
    //         '<option id="m2" value="m2">m2</option>' +
    //         '<option id="m3" value="m3">m3</option>' +
    //         '<option id="m4" value="m4">m4</option>' +
    //         '</select>')
    //     var div = make('<div hx-post="/include" hx-include="#multiSelect"></div>')
    //
    //     div.click()
    //     this.server.respond()
    //     values.should.deep.equal({})
    //
    //     byId('m1').selected = true
    //     div.click()
    //     this.server.respond()
    //     values.should.deep.equal({ multiSelect: 'm1' })
    //
    //     byId('m1').selected = true
    //     byId('m3').selected = true
    //     div.click()
    //     this.server.respond()
    //     values.should.deep.equal({ multiSelect: ['m1', 'm3'] })
    // })
    //
    // it('properly handles multiple select input referred to externally and then via a form then it will only be included once', function() {
    //     var values
    //     this.server.respondWith('Post', '/include', function(xhr) {
    //         values = getParameters(xhr)
    //         xhr.respond(204, {}, '')
    //     })
    //     make('<form id="f1"><select id="multiSelect" name="multiSelect" multiple="multiple">' +
    //         '<option id="m1" value="m1">m1</option>' +
    //         '<option id="m2" value="m2">m2</option>' +
    //         '<option id="m3" value="m3">m3</option>' +
    //         '<option id="m4" value="m4">m4</option>' +
    //         '</select></form>')
    //     var div = make('<div hx-post="/include" hx-include="previous #multiSelect,#f1"></div>')
    //
    //     div.click()
    //     this.server.respond()
    //     values.should.deep.equal({})
    //
    //     byId('m1').selected = true
    //     div.click()
    //     this.server.respond()
    //     values.should.deep.equal({ multiSelect: 'm1' })
    //
    //     byId('m1').selected = true
    //     byId('m3').selected = true
    //     div.click()
    //     this.server.respond()
    //     values.should.deep.equal({ multiSelect: ['m1', 'm3'] })
    // })
    //
    // it('Two inputs can be referred to externally', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test')
    //         params.i2.should.equal('test')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<input id="i1" name="i1" value="test"/>')
    //     make('<input id="i2" name="i2" value="test"/>')
    //     var div = make('<div hx-post="/include" hx-include="#i1, #i2"></div>')
    //     div.click()
    //     this.server.respond()
    //     div.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('A form can be referred to externally', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test')
    //         params.i2.should.equal('test')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<form id="f1">' +
    //         '<input name="i1" value="test"/>' +
    //         '<input  name="i2" value="test"/>' +
    //         '</form> ')
    //     var div = make('<div hx-post="/include" hx-include="#f1"></div>')
    //     div.click()
    //     this.server.respond()
    //     div.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('By default an input includes itself w/ data-* prefix', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     var div = make('<div data-hx-target="this"><input data-hx-post="/include" data-hx-trigger="click" id="i1" name="i1" value="test"/></div>')
    //     var input = byId('i1')
    //     input.click()
    //     this.server.respond()
    //     div.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('If the element is not includeable, its descendant inputs are included', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test')
    //         params.i2.should.equal('test')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<div id="i"><input name="i1" value="test"/><input name="i2" value="test"/></div>')
    //     var div = make('<div hx-post="/include" hx-include="#i"></div>')
    //     div.click()
    //     this.server.respond()
    //     div.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('The `closest` modifier can be used in the hx-include selector', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test')
    //         params.i2.should.equal('test')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<div id="i"><input name="i1" value="test"/><input name="i2" value="test"/>' +
    //         '<button id="btn" hx-post="/include" hx-include="closest div"></button></div>')
    //     var btn = byId('btn')
    //     btn.click()
    //     this.server.respond()
    //     btn.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('The `this` modifier can be used in the hx-include selector', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test')
    //         params.i2.should.equal('test')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<div id="i" hx-include="this"><input name="i1" value="test"/><input name="i2" value="test"/>' +
    //         '<button id="btn" hx-post="/include"></button></div>')
    //     var btn = byId('btn')
    //     btn.click()
    //     this.server.respond()
    //     btn.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('Multiple extended selectors can be used in hx-include', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test')
    //         params.i2.should.equal('foo')
    //         params.i3.should.equal('bar')
    //         params.i4.should.equal('test2')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<input name="i4" value="test2" id="i4"/>' +
    //         '<div id="i">' +
    //         '<input name="i1" value="test"/>' +
    //         '<input name="i2" value="foo"/>' +
    //         '<button id="btn" hx-post="/include" hx-include="closest div, next input, #i4"></button>' +
    //         '</div>' +
    //         '<input name="i3" value="bar"/>')
    //     var btn = byId('btn')
    //     btn.click()
    //     this.server.respond()
    //     btn.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('hx-include processes extended selector in between standard selectors', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test')
    //         should.equal(params.i2, undefined)
    //         params.i3.should.equal('bar')
    //         params.i4.should.equal('test2')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<input name="i4" value="test2" id="i4"/>' +
    //         '<div id="i">' +
    //         '<input name="i1" value="test" id="i1"/>' +
    //         '<input name="i2" value="foo"/>' +
    //         '<button id="btn" hx-post="/include" hx-include="#i1, next input, #i4"></button>' +
    //         '</div>' +
    //         '<input name="i3" value="bar"/>')
    //     var btn = byId('btn')
    //     btn.click()
    //     this.server.respond()
    //     btn.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('hx-include processes nested standard selectors correctly', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test')
    //         params.i2.should.equal('foo')
    //         params.i3.should.equal('bar')
    //         should.equal(params.i4, undefined)
    //         should.equal(params.i5, undefined)
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<input name="i4" value="test2" id="i4"/>' +
    //         '<div id="i">' +
    //         '<input name="i1" value="test" id="i1"/>' +
    //         '<input name="i2" value="foo"/>' +
    //         '<input name="i5" value="test"/>' +
    //         '<button id="btn" hx-post="/include" hx-include="next input, #i > :is([name=\'i1\'], [name=\'i2\'])"></button>' +
    //         '</div>' +
    //         '<input name="i3" value="bar"/>')
    //     var btn = byId('btn')
    //     btn.click()
    //     this.server.respond()
    //     btn.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('hx-include processes wrapped next/previous selectors correctly', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         should.equal(params.i1, undefined)
    //         params.i2.should.equal('foo')
    //         params.i3.should.equal('bar')
    //         should.equal(params.i4, undefined)
    //         should.equal(params.i5, undefined)
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<input name="i4" value="test2" id="i4"/>' +
    //         '<div id="i">' +
    //         '<input name="i1" value="test" id="i1"/>' +
    //         '<input name="i2" value="foo"/>' +
    //         '<button id="btn" hx-post="/include" hx-include="next <#nonexistent, input/>, previous <#i5, [name=\'i2\'], #i4/>"></button>' +
    //         '</div>' +
    //         '<input name="i3" value="bar"/>' +
    //         '<input name="i5" value="test"/>')
    //     var btn = byId('btn')
    //     btn.click()
    //     this.server.respond()
    //     btn.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('hx-include processes wrapped closest selector correctly', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         should.equal(params.i1, undefined)
    //         params.i2.should.equal('bar')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<section>' +
    //         '<input name="i1" value="foo"/>' +
    //         '<div>' +
    //         '<input name="i2" value="bar"/>' +
    //         '<button id="btn" hx-post="/include" hx-include="closest <section, div/>"></button>' +
    //         '</div>' +
    //         '</section>')
    //     var btn = byId('btn')
    //     btn.click()
    //     this.server.respond()
    //     btn.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('`inherit` can be used to expand parent hx-include', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test1')
    //         params.i2.should.equal('test2')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<div hx-include="#i1">' +
    //         '   <button id="btn" hx-include="inherit, #i2" hx-post="/include"></button>' +
    //         '</div>' +
    //         '<input id="i1" name="i1" value="test1"/>' +
    //         '<input id="i2" name="i2" value="test2"/>')
    //     var btn = byId('btn')
    //     btn.click()
    //     this.server.respond()
    //     btn.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('`inherit` can be used to expand multiple parents hx-include', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test1')
    //         params.i2.should.equal('test2')
    //         params.i3.should.equal('test3')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<div hx-include="#i1">' +
    //         '   <div hx-include="inherit, #i2">' +
    //         '       <button id="btn" hx-include="inherit, #i3" hx-post="/include"></button>' +
    //         '   </div>' +
    //         '</div>' +
    //         '<input id="i1" name="i1" value="test1"/>' +
    //         '<input id="i2" name="i2" value="test2"/>' +
    //         '<input id="i3" name="i3" value="test3"/>')
    //     var btn = byId('btn')
    //     btn.click()
    //     this.server.respond()
    //     btn.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('`inherit` chain breaks properly', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         should.not.exist(params.i1)
    //         params.i2.should.equal('test2')
    //         params.i3.should.equal('test3')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<div hx-include="#i1">' +
    //         '   <div hx-include="#i2">' +
    //         '       <button id="btn" hx-include="inherit, #i3" hx-post="/include"></button>' +
    //         '   </div>' +
    //         '</div>' +
    //         '<input id="i1" name="i1" value="test1"/>' +
    //         '<input id="i2" name="i2" value="test2"/>' +
    //         '<input id="i3" name="i3" value="test3"/>')
    //     var btn = byId('btn')
    //     btn.click()
    //     this.server.respond()
    //     btn.innerHTML.should.equal('Clicked!')
    // })
    //
    // it('`inherit` syntax regex properly catches keyword', function() {
    //     this.server.respondWith('POST', '/include', function(xhr) {
    //         var params = getParameters(xhr)
    //         params.i1.should.equal('test1')
    //         params.i2.should.equal('test2')
    //         params.i3.should.equal('test3')
    //         xhr.respond(200, {}, 'Clicked!')
    //     })
    //     make('<div hx-include="#i1">' +
    //         '   <div hx-include="#i2,   inherit,.nonexistent-class">' +
    //         '       <button id="btn" hx-include="customtag,inherit   , #i3" hx-post="/include"></button>' +
    //         '   </div>' +
    //         '</div>' +
    //         '<input id="i1" name="i1" value="test1"/>' +
    //         '<input id="i2" name="i2" value="test2"/>' +
    //         '<input id="i3" name="i3" value="test3"/>')
    //     var btn = byId('btn')
    //     btn.click()
    //     this.server.respond()
    //     btn.innerHTML.should.equal('Clicked!')
    // })
})
