import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VOICE_KEY, getSpeechRecognition, speechLang, readTranscript, composeValue,
  voiceErrorMessage, isBlockingError, readVoicePrefs, writeVoicePrefs,
} from '../../web/components/voice.js';

test('getSpeechRecognition prefers the standard name and tolerates missing globals', () => {
  const F = function () {};
  const G = function () {};
  assert.equal(getSpeechRecognition({ SpeechRecognition: F }), F);
  assert.equal(getSpeechRecognition({ webkitSpeechRecognition: G }), G);
  assert.equal(getSpeechRecognition({ SpeechRecognition: F, webkitSpeechRecognition: G }), F);
  assert.equal(getSpeechRecognition({}), null);
  assert.equal(getSpeechRecognition(undefined), null);
  assert.equal(getSpeechRecognition({ SpeechRecognition: 'x' }), null);
});

test('speechLang uses navigator.language or en-US', () => {
  assert.equal(speechLang({ language: 'de-DE' }), 'de-DE');
  assert.equal(speechLang({ language: 'pt' }), 'pt');
  assert.equal(speechLang({ language: '' }), 'en-US');
  assert.equal(speechLang({}), 'en-US');
  assert.equal(speechLang({ language: '??' }), 'en-US');
  assert.equal(speechLang(undefined), 'en-US');
});

test('readTranscript splits final and interim text', () => {
  const results = [
    Object.assign([{ transcript: 'a trip' }], { isFinal: true }),
    Object.assign([{ transcript: ' to Lisbon' }], { isFinal: false }),
  ];
  assert.deepEqual(readTranscript({ results, resultIndex: 1 }), { finalText: 'a trip', interimText: 'to Lisbon' });
  assert.deepEqual(readTranscript({ results: [] }), { finalText: '', interimText: '' });
});

test('composeValue joins base and spoken text', () => {
  assert.equal(composeValue('', 'x'), 'x');
  assert.equal(composeValue('a ', 'b'), 'a b');
  assert.equal(composeValue('a', ''), 'a');
});

test('voiceErrorMessage and isBlockingError', () => {
  assert.equal(voiceErrorMessage('not-allowed'), "Microphone access is blocked. Allow it in the browser's site settings to use voice input.");
  assert.equal(voiceErrorMessage('service-not-allowed'), voiceErrorMessage('not-allowed'));
  assert.equal(voiceErrorMessage('no-speech'), 'No speech was heard. Try again.');
  assert.equal(voiceErrorMessage('audio-capture'), 'No microphone was found.');
  assert.equal(voiceErrorMessage('network'), "The browser's speech service could not be reached. You can type instead.");
  assert.equal(voiceErrorMessage('language-not-supported'), 'Voice input is not available for your browser language.');
  assert.equal(voiceErrorMessage('aborted'), '');
  assert.equal(voiceErrorMessage('weird'), 'Voice input stopped unexpectedly. You can type instead.');
  assert.equal(isBlockingError('not-allowed'), true);
  assert.equal(isBlockingError('service-not-allowed'), true);
  assert.equal(isBlockingError('network'), false);
  assert.equal(isBlockingError('no-speech'), false);
});

test('voice prefs round-trip and survive bad storage', () => {
  const m = new Map();
  const storage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) };
  const defaults = { autoSend: false, noticeAccepted: false };
  assert.deepEqual(readVoicePrefs(storage), defaults);
  assert.equal(writeVoicePrefs(storage, { autoSend: true, noticeAccepted: true }), true);
  assert.deepEqual(JSON.parse(m.get(VOICE_KEY)), { v: 1, autoSend: true, noticeAccepted: true });
  assert.deepEqual(readVoicePrefs(storage), { autoSend: true, noticeAccepted: true });
  m.set(VOICE_KEY, '{not json');
  assert.deepEqual(readVoicePrefs(storage), defaults);
  m.set(VOICE_KEY, JSON.stringify({ autoSend: 'yes' }));
  assert.deepEqual(readVoicePrefs(storage), defaults);
  const bad = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } };
  assert.deepEqual(readVoicePrefs(bad), defaults);
  assert.equal(writeVoicePrefs(bad, defaults), false);
  assert.deepEqual(readVoicePrefs(null), defaults);
  assert.equal(writeVoicePrefs(null, defaults), false);
});

test('mic icon is a constant aria-hidden svg', async () => {
  const { icon } = await import('../../web/components/icons.js');
  const a = icon('mic');
  assert.match(a, /aria-hidden="true"/);
  assert.match(a, /viewBox="0 0 24 24"/);
  assert.equal(icon('mic'), a);
});
