/*
 * Runs a compiled OWL web patch in an AudioWorklet (public/audio-worklet/patch-processor.js).
 *
 * The page fetches the patch's Emscripten build as text (fetchPatchJavaScriptFile, via
 * owl.setPatchSource) and posts it to the worklet, which evaluates it. Everything the patch needs
 * crosses the worklet's MessagePort:
 *
 *   page -> worklet   { type: 'load', source }
 *                     { type: 'param', id, value }          parameter 0..1
 *                     { type: 'button', id, value }         1 PUSHBUTTON, 4 BUTTON_A, 5 BUTTON_B ...
 *                     { type: 'midi', status, d1, d2 }
 *                     { type: 'meter', enable, samples }    start or stop the meter data
 *   worklet -> page   { type: 'ready', patchName, parameterNames, parameters }
 *                     { type: 'state', buttons, parameters, message, status, blocks, peak, finite }
 *                     { type: 'meter', peak: {in, out}, rms: {in, out} }   per channel, 0..1
 *                     { type: 'scope', sampleRate, samples: [Float32Array, Float32Array] }
 *                     { type: 'error', message }
 *
 * Audio input reaches the worklet through that.inputTarget (a GainNode), audio out through
 * connectToOutput. The functions that used to read the patch synchronously (getParameter,
 * getButtons, getMessage ...) answer from the last 'state' message.
 */

var owl = owl || {};

owl.audioContext = null;
owl.patchSource = null;
owl.workletUrl = (typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env.BASE_URL : '/') +
    'audio-worklet/patch-processor.js';

owl.webAudioApiIsAvailable = function(){
    return (!!window.AudioContext || !!window.webkitAudioContext) && typeof window.AudioWorkletNode !== 'undefined';
};

// The text of the patch's web build, set by the action that fetches it.
owl.setPatchSource = function(source){
    owl.patchSource = source;
};

var getUserMedia = function(constraints){
    if(navigator.mediaDevices && navigator.mediaDevices.getUserMedia){
        return navigator.mediaDevices.getUserMedia(constraints);
    }
    return Promise.reject(new Error('no getUserMedia'));
};

// options.source: the patch's web build, instead of the one owl.setPatchSource set (the second patch of an A/B
// compare); options.expose === false: do not publish the instance as globalThis.__owlPatchAudio (the first
// patch's stays the one the browser checks read).
owl.initPatchAudio = function (options) {
    options = options || {};
    if(owl.webAudioApiIsAvailable()){
        var AudioContext = window.AudioContext || window.webkitAudioContext;
        owl.audioContext = owl.audioContext || new AudioContext(); // makes sure there's only one audioContext
    } else {
        throw new Error('no web audio api');
    }
    var ctx = owl.audioContext;
    var source = typeof options.source === 'string' ? options.source : owl.patchSource;

    var that = {};
    that.model = {
	inputNode: null,
	fileNode: null,
	micNode: null
    };
    that.audioContext = ctx;

    // Stable endpoints, so callers can connect before the worklet is up: input in, patch out.
    var inputGain = ctx.createGain();
    var outputGain = ctx.createGain();
    that.inputTarget = inputGain; // for the keyboard's Sine and Saw modes (lib/keyTone) and audio input
    that.node = null;       // the AudioWorkletNode, once ready
    that.patchName = '';
    that.parameterNames = [];
    that.parameterValues = [];
    that.buttons = 0;
    that.message = '';
    that.status = '';
    that.stats = { blocks: 0, peak: 0, finite: true };
    that.meter = null;      // { peak, rms } last received
    that.scope = null;      // { sampleRate, samples } last received
    var meterListeners = [];
    var scopeListeners = [];
    var queue = [];         // messages sent before the worklet was ready

    var send = function(msg, transfer){
	if(that.node){
	    that.node.port.postMessage(msg, transfer);
	}else{
	    queue.push(msg);
	}
    };

    var onMessage = function(msg){
	switch(msg.type){
	case 'state':
	    that.buttons = msg.buttons;
	    that.parameterValues = msg.parameters;
	    that.message = msg.message;
	    that.status = msg.status;
	    that.stats = { blocks: msg.blocks, peak: msg.peak, finite: msg.finite };
	    break;
	case 'meter':
	    that.meter = { peak: msg.peak, rms: msg.rms };
	    meterListeners.forEach(function(cb){ cb(that.meter); });
	    break;
	case 'scope':
	    that.scope = { sampleRate: msg.sampleRate, samples: msg.samples };
	    scopeListeners.forEach(function(cb){ cb(that.scope); });
	    break;
	case 'error':
	    console.error('patch worklet: ' + msg.message);
	    break;
	}
    };

    // Resolves when the patch is running in the worklet and its names and values are known.
    that.ready = new Promise(function(resolve, reject){
	if(typeof source !== 'string' || !source){
	    reject(new Error('no patch source'));
	    return;
	}
	ctx.audioWorklet.addModule(owl.workletUrl).then(function(){
	    var node = new AudioWorkletNode(ctx, 'owl-patch', {
		numberOfInputs: 1,
		numberOfOutputs: 1,
		channelCount: 2,
		channelCountMode: 'explicit',
		outputChannelCount: [2]
	    });
	    node.port.onmessage = function(e){
		var msg = e.data || {};
		if(msg.type === 'ready'){
		    that.patchName = msg.patchName;
		    that.parameterNames = msg.parameterNames;
		    that.parameterValues = msg.parameters;
		    that.node = node;
		    inputGain.connect(node);
		    node.connect(outputGain);
		    queue.forEach(function(m){ node.port.postMessage(m); });
		    queue = [];
		    resolve(that);
		}else if(msg.type === 'error' && !that.node){
		    reject(new Error(msg.message));
		}else{
		    onMessage(msg);
		}
	    };
	    node.port.postMessage({ type: 'load', source: source });
	}).catch(reject);
    });

    that.getNumInputs = function () {
	return 2;
    };

    that.getNumOutputs = function () {
	return 2;
    };

    that.getMessage = function() {
	return that.message;
    };

    that.getStatus = function() {
	return that.status;
    };

    // Change the input into the OWL patch node
    that.connectInput = function (node) {
        that.clearInput();
        node.connect(inputGain);
        that.model.inputNode = node;
    };

    that.clearInput = function () {
        if (that.model.inputNode) {
            that.model.inputNode.disconnect(inputGain);
        }
        that.model.inputNode = null;
    };

    that.useMicrophoneInput = function () {
	if (that.model.micNode) {
	    that.connectInput(that.model.micNode);
	} else {
	    getUserMedia({audio: true}).then(function (stream) {
                that.model.micNode = ctx.createMediaStreamSource(stream);
		that.connectInput(that.model.micNode);
	    }, function (err) {
		console.error(err);
	    });
	}
    };

    that.useFileInput = function (audioNode) {
        // A media element can be the source of one node only, and the Play tab's audio element is a new one each time the
        // tab is shown: a source made for an earlier element is silent for the page's current one.
        if(!that.model.fileNode || that.model.fileElement !== audioNode){
            that.model.fileNode = ctx.createMediaElementSource(audioNode);
            that.model.fileElement = audioNode;
        }
        that.connectInput(that.model.fileNode);
    };

    that.onFileSelect = function (files) {
	var fileUrl = files[0] ? URL.createObjectURL(files[0]) : '';
	var audioElement = document.getElementById('patch-test-audio');
	audioElement.src = fileUrl;
    };

    that.getParameterName = function(pid){
	return that.parameterNames[pid] || '';
    };

    that.getPatchName = function(){
	return that.patchName;
    };

    that.setButton = function(key, value) {
	// key should be 1 for PUSHBUTTON, 4 for BUTTON_A, 5 for BUTTON_B et c
	send({ type: 'button', id: key, value: value });
	// reflect it at once; the next state message confirms it
	if(value){
	    that.buttons |= (1 << key);
	}else{
	    that.buttons &= ~(1 << key);
	}
        return that;
    };

    that.getParameter = function(key) {
	var v = that.parameterValues[key];
	return v === undefined ? 0.5 : v;
    };

    that.update = function (key, value) {
	if(key < 80){
	    send({ type: 'param', id: key, value: value });
	    that.parameterValues[key] = value;
	}else if(key == 80){
	    that.setButton(1, value);
	    that.setButton(4, value);
	}else{
	    that.setButton(key-80+4, value);
	}
	return that;
    };

    that.getButtons = function() {
        return that.buttons;
    };

    that.getPushButtonLedColour = function(){
        var buttonState = that.buttons;
        if(buttonState & 0x04){ // bit 3 high is green
            return 'green';
        }
        if(buttonState & 0x08){ // bit 4 high is red
            return 'red';
        }
        return null;
    };

    // options.destination: a node to connect to instead of the speakers (the A/B compare's crossfade gains).
    that.connectToOutput = function(options){
        options = options || {};
        var destination = options.destination || ctx.destination;
        if(options.outputs === 1){
            var splitter = ctx.createChannelSplitter(2);
            outputGain.connect(splitter);
            that.outputNode = splitter;
        } else {
            that.outputNode = outputGain;
        }
        that.outputNode.connect(destination);
    };

    // A tap on the patch's output for recording: { stream, release }. Silent while the output is disconnected.
    that.createRecordingStream = function(){
        var destination = ctx.createMediaStreamDestination();
        outputGain.connect(destination);
        return {
            stream: destination.stream,
            release: function(){
                try { outputGain.disconnect(destination); } catch(e) { /* already disconnected */ }
            }
        };
    };

    that.disconnectFromOutput = function(){
        if(that.outputNode){
            that.outputNode.disconnect();
            if(that.outputNode !== outputGain){
                outputGain.disconnect();
            }
        }
    };

    // The patches that get what this one gets (an A/B compare, lib/compare): the audio that reaches inputTarget,
    // whatever its source, and the MIDI messages. Returns a function that ends it.
    var mirrors = [];
    that.addMirror = function(other){
	mirrors.push(other);
	inputGain.connect(other.inputTarget);
	return function(){
	    mirrors = mirrors.filter(function(m){ return m !== other; });
	    try { inputGain.disconnect(other.inputTarget); } catch(e) { /* already disconnected */ }
	};
    };

    that.processMidi = function(status, d1, d2) {
	send({ type: 'midi', status: status, d1: d1, d2: d2 });
	mirrors.forEach(function(m){ m.processMidi(status, d1, d2); });
	return 0;
    };

    // Meter data: levels (peak and RMS per channel, in and out) about 40 times a second, and with
    // { samples: true } blocks of output samples for an audio scope or frequency graph.
    // Returns a function that stops the subscription.
    var updateMeter = function(){
	var samples = scopeListeners.length > 0;
	send({ type: 'meter', enable: meterListeners.length > 0 || samples, samples: samples });
    };

    that.onMeter = function(cb){
	meterListeners.push(cb);
	updateMeter();
	return function(){
	    meterListeners = meterListeners.filter(function(f){ return f !== cb; });
	    updateMeter();
	};
    };

    that.onScope = function(cb){
	scopeListeners.push(cb);
	updateMeter();
	return function(){
	    scopeListeners = scopeListeners.filter(function(f){ return f !== cb; });
	    updateMeter();
	};
    };

    // Stops the worklet and drops the audio graph.
    that.close = function(){
	if(that.node){
	    that.node.port.onmessage = null;
	    that.node.disconnect();
	    that.node = null;
	}
	inputGain.disconnect();
    };

    if(options.expose !== false){
	globalThis.__owlPatchAudio = that; // for the browser checks
    }

    return that;
};

export default owl;
