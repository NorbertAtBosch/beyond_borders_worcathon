export async function installSpeechStub(page, { supported = true, noticeAccepted = false, autoSend = false } = {}) {
  await page.addInitScript((opts) => {
    delete window.webkitSpeechRecognition;
    delete window.SpeechRecognition;
    if (opts.supported) {
      window.__speech = { instances: [] };
      class FakeRecognition {
        constructor() {
          this.lang = '';
          this.interimResults = false;
          this.continuous = false;
          this.maxAlternatives = 1;
          this.onresult = null;
          this.onerror = null;
          this.onend = null;
          this.started = false;
          this.stopped = false;
          this.aborted = false;
        }
        start() {
          this.started = true;
          window.__speech.instances.push(this);
        }
        stop() {
          this.stopped = true;
          setTimeout(() => { if (this.onend) this.onend(); }, 0);
        }
        abort() {
          this.aborted = true;
          setTimeout(() => { if (this.onend) this.onend(); }, 0);
        }
      }
      window.SpeechRecognition = FakeRecognition;
      Object.defineProperties(window.__speech, Object.getOwnPropertyDescriptors({
        get last() { return this.instances[this.instances.length - 1]; },
        say(parts) {
          const results = parts.map((p) => {
            const alt = [{ transcript: p.text, confidence: 0.9 }];
            alt.isFinal = !!p.final;
            return alt;
          });
          this.last.onresult({ resultIndex: 0, results });
        },
        end() { this.last.onend(); },
        fail(code) {
          this.last.onerror({ error: code });
          this.last.onend();
        },
      }));
    }
    if ((opts.noticeAccepted || opts.autoSend) && !sessionStorage.getItem('bb.voice.seeded')) {
      sessionStorage.setItem('bb.voice.seeded', '1');
      localStorage.setItem('bb.voice.v1', JSON.stringify({ v: 1, autoSend: opts.autoSend, noticeAccepted: opts.noticeAccepted }));
    }
  }, { supported, noticeAccepted, autoSend });
}
