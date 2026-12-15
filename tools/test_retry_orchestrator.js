// Offline checks for the retry orchestrator in frontend/autoloader/app.js.
//
// The orchestrator watches the same log lines as the progress bar, so it is
// driven here through a fake DOM: the MutationObserver callback is captured
// and fed console lines with a controllable clock. What matters is the
// policy: clean failures reload the page automatically and within budget,
// dirty failures never re-exploit, and a wedged pre-kernel stage recovers.
//
// The launch consent gate runs through the same fake DOM. The page script is
// executed exactly like the builder executes it -- wrapped in an AsyncFunction
// and awaited before boot -- so the awaited gate and a rejecting refusal
// behave here as they do on the console: Run stores the choice for the
// session and the chain proceeds, Exit rejects the startup so nothing at all
// runs, and a remembered consent goes straight to the chain.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('frontend/autoloader/app.js', 'utf8');

function makeElement(tag, id) {
  return {
    tagName: tag, id: id || '', nodeType: 1, children: [], style: {}, attributes: {},
    textContent: '', className: '', parentNode: null, listeners: [],
    setAttribute(key, value) { this.attributes[key] = String(value); },
    addEventListener(type, fn) { this.listeners.push(fn); },
    appendChild(child) { this.children.push(child); child.parentNode = this; return child; },
    removeChild(child) {
      const at = this.children.indexOf(child);
      if (at >= 0) this.children.splice(at, 1);
      child.parentNode = null;
      return child;
    },
    get childNodes() { return this.children; },
    get firstElementChild() { return this.children[0] || null; },
  };
}

function makePage(options = {}) {
  const consoleEl = makeElement('div', 'console');
  const body = makeElement('body');
  const observers = [];
  let clock = 1000000;
  let dead = false;
  const intervals = new Map();
  let nextTimerId = 1;
  const store = {};
  const timeouts = new Map();
  const fetchCalls = [];
  const elfBytes = new Uint8Array(0x1000);
  elfBytes.set([0x7f, 0x45, 0x4c, 0x46]);
  if (options.kernelState) store['wamp_kernel_state'] = options.kernelState;
  if (options.elfPartial) store['wamp_elf_partial'] = '1';
  // The consent default matches a browser session that already confirmed the
  // launch: every existing orchestrator test runs past the gate, and the
  // consent tests below opt out with { consent: false }.
  if (options.consent !== false) store['wamp_launch_consent'] = '1';

  const sandbox = {
    console,
    Date: { now: () => clock },
    Math, parseInt, String, Number, RegExp, Error,
    document: {
      title: '',
      body,
      createElement: (tag) => makeElement(tag),
      getElementById: (id) => (id === 'console' ? consoleEl : null),
    },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe(target, options) { this.target = target; this.options = options; }
      disconnect() {}
    },
    setInterval(fn, ms) {
      const entry = { fn, ms: ms || 0, next: clock + (ms || 0) };
      intervals.set(nextTimerId, entry);
      return nextTimerId++;
    },
    clearInterval(id) { intervals.delete(id); },
    setTimeout(fn, ms) {
      timeouts.set(nextTimerId, { fn, at: clock + (ms || 0) });
      return nextTimerId++;
    },
    clearTimeout(id) { timeouts.delete(id); },
    sessionStorage: {
      getItem: (key) => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null),
      setItem: (key, value) => { store[key] = String(value); },
      removeItem: (key) => { delete store[key]; },
    },
    location: {
      reloadCalls: 0,
      reload() {
        this.reloadCalls++;
        // A real reload navigates away and no timer ever fires again.
        dead = true;
      },
    },
    DataView, Uint8Array, ArrayBuffer,
    // The builder emits these before the startup scripts run; the defaults
    // describe a split chain page whose autoload ELF is a cache sibling.
    STANDALONE: options.standalone !== undefined ? options.standalone : {
      payloadCount: 3,
      payloadNames: ['elfldr-check.js', 'relapse.js', 'autoload.js'],
      payloads: [
        { name: 'elfldr-check.js', path: '/repo/payloads/elfldr-check.js', args: ['relapse'] },
        { name: 'relapse.js', path: '/repo/payloads/relapse.js', args: [] },
        { name: 'autoload.js', path: '/repo/payloads/autoload.js', args: ['wamphyre-autoload.elf'] },
      ],
    },
    EMBEDDED_BINARIES: options.embeddedBinaries,
    fetch: async (path) => {
      fetchCalls.push(String(path));
      if (options.elfFetchFailures && fetchCalls.length <= options.elfFetchFailures)
        return { ok: false, arrayBuffer: async () => new ArrayBuffer(4) };
      if (options.elfFetch === 'fail') return { ok: false, arrayBuffer: async () => new ArrayBuffer(4) };
      if (options.elfFetch === 'reject') throw new Error('network error');
      if (options.elfFetch === 'garbage')
        return { ok: true, arrayBuffer: async () => new ArrayBuffer(0x2000) };
      return { ok: true, arrayBuffer: async () => elfBytes.buffer.slice(0) };
    },
  };
  sandbox.window = sandbox;
  sandbox.__pageSource = source;
  vm.createContext(sandbox);
  let bootRefused = null;
  // Run the page script exactly like the builder does: wrapped in an
  // AsyncFunction and awaited. The file's top level is that wrapper's body
  // (frontend/autoloader/app.js explains why it carries no IIFE of its own),
  // so its top-level await suspends the runner until the consent choice is
  // made, and a refusal -- the latch or a declined launch -- rejects it. A
  // rejection is the builder's documented way for a startup script to refuse
  // boot, so it is captured as bootRefused; the promise never rejects past
  // this point.
  const startup = vm.runInContext(
    '(async function () {\n' +
    '  var AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;\n' +
    '  await new AsyncFunction(__pageSource).call(window);\n' +
    '})()',
    sandbox, { filename: 'startup-runner.js' }
  ).catch((error) => {
    bootRefused = error;
  });

  function tick(ms) {
    if (dead) {
      clock += ms;
      return;
    }
    const end = clock + ms;
    while (clock < end) {
      clock += Math.min(250, end - clock);
      for (const [id, entry] of [...timeouts]) {
        if (entry.at <= clock) {
          timeouts.delete(id);
          entry.fn();
        }
      }
      for (const [id, entry] of [...intervals]) {
        if (entry.next <= clock) {
          entry.next += entry.ms;
          entry.fn();
        }
      }
      if (dead) break;
    }
  }

  // Feed one console line exactly the way site.js writes them.
  function say(text, type) {
    const line = makeElement('div');
    line.textContent = text;
    line.className = 'log-line log-' + (type || 'log');
    line.parentNode = consoleEl;
    consoleEl.children.push(line);
    for (const observer of observers)
      observer.callback([{ target: consoleEl, addedNodes: [line] }]);
    // The page observer never mutates the tree here, so prune manually.
    while (consoleEl.children.length > 80) consoleEl.children.shift();
  }

  function findElement(root, id) {
    if (root.id === id) return root;
    for (const child of root.children || []) {
      const hit = findElement(child, id);
      if (hit) return hit;
    }
    return null;
  }
  const label = () => findElement(body, 'progressLabel').textContent;
  const state = () => {
    const progress = findElement(body, 'progressContainer');
    return (progress && progress.attributes['data-state']) || '';
  };

  return {
    say, tick, label, state, consoleEl, startup,
    find: (id) => findElement(body, id),
    click(id) {
      const el = findElement(body, id);
      for (const fn of (el && el.listeners) || []) fn();
    },
    consented: () => store['wamp_launch_consent'] || null,
    reloadCalls: () => sandbox.location.reloadCalls,
    retries: () => sandbox.sessionStorage.getItem('wamp_rt_count'),
    setRetries(n) { if (n === null) sandbox.sessionStorage.removeItem('wamp_rt_count'); else sandbox.sessionStorage.setItem('wamp_rt_count', String(n)); },
    preKernelRetries: () => sandbox.sessionStorage.getItem('wamp_pk_count'),
    setPreKernelRetries(n) { if (n === null) sandbox.sessionStorage.removeItem('wamp_pk_count'); else sandbox.sessionStorage.setItem('wamp_pk_count', String(n)); },
    elfPartial: () => store['wamp_elf_partial'] || null,
    setElfPartial(n) { if (n === null) delete store['wamp_elf_partial']; else store['wamp_elf_partial'] = String(n); },
    kernelState: () => store['wamp_kernel_state'] || null,
    bootRefused: () => bootRefused,
    fetches: () => fetchCalls.slice(),
    payloadElf: () => sandbox.WAMP_PAYLOAD_BYTES || null,
    payloadElfName: () => sandbox.WAMP_PAYLOAD_NAME || null,
  };
}

// The full happy path, as the real page logs it.
function runSuccessFlow(page) {
  page.say('[*] Starting WebKit exploit');
  page.say('ARW ready', 'success');
  page.say('=== [1/3] elfldr-check.js ===', 'success');
  page.say('No ELF loader is accepting connections on port 9021. Continuing.', 'info');
  page.say('=== [2/3] poops.js ===', 'success');
  page.say('[*] stage 0: 42 attempts in 84 ms', 'log');
  page.say('=== [3/3] autoload.js ===', 'success');
  page.say('Autoload: sent 123456 bytes of autoload.elf to elfldr.', 'success');
  page.say('=== queue finished: 3/3 completed, 0 failed ===', 'success');
}

(async () => {
  // 1. Success: done, no reload, and the retry counter does not survive.
  {
    const page = makePage();
    page.setRetries(2);
    runSuccessFlow(page);
    page.tick(120000);
    assert.equal(page.state(), 'done');
    assert.match(page.label(), /Autoload finished\./);
    assert.equal(page.reloadCalls(), 0);
    assert.equal(page.retries(), null);
  }

  // 2. Clean failure: automatic countdown, then a reload, and the attempt
  // is counted so a wedged loop cannot spin forever. The failure carries
  // Relapse's explicit cleanup verdict, which is what makes it retryable.
  {
    const page = makePage();
    page.say('[*] Starting WebKit exploit');
    page.say('ARW ready', 'success');
    page.say('=== [1/3] elfldr-check.js ===', 'success');
    page.say('=== [2/3] relapse.js ===', 'success');
    page.say('the exploit stopped before kernel r/w was established', 'error');
    page.say('Cleanup: verified the kernel state was restored', 'success');
    page.say('=== [3/3] autoload.js ===', 'success');
    page.say('The exploit did not complete; no ELF was sent.', 'error');
    page.say('=== queue finished: 2/3 completed, 1 failed ===', 'error');
    assert.match(page.label(), /automatic retry 1 of 3/);
    assert.equal(page.state(), 'retry');
    page.tick(4900);
    assert.equal(page.reloadCalls(), 0, 'the countdown must outlive the first seconds');
    page.tick(300);
    assert.equal(page.reloadCalls(), 1);
    assert.equal(page.retries(), '1');
  }

  // 3. Dirty failure: the kernel was left modified or unverifiable, so the
  // orchestrator must refuse to re-exploit no matter how the queue ends.
  {
    const page = makePage();
    page.say('ARW ready', 'success');
    page.say('=== [2/3] poops.js ===', 'success');
    page.say('REBOOT NOW -- the trigger fired and the teardown did not complete', 'error');
    page.say('=== [3/3] autoload.js ===', 'success');
    page.say('Autoload: sent 123456 bytes of autoload.elf to elfldr.', 'success');
    page.say('=== queue finished: 3/3 completed, 0 failed ===', 'success');
    assert.match(page.label(), /Reboot required/);
    assert.equal(page.state(), 'error');
    page.tick(120000);
    assert.equal(page.reloadCalls(), 0);
  }

  // 4. Every dirty marker means reboot, including the milder wordings.
  for (const [line, type] of [
    ['REBOOT NOW -- the trigger fired and the teardown did not complete', 'error'],
    ['reboot now, from this page.', 'error'],
    ['REBOOT the console.', 'warn'],
    ['cleanup failed: the ROP chain died at chain.run', 'error'],
    ['Cleanup: failed', 'error'],
    ['cleanup: aio cleanup failed (1 skipped, 1 failed)', 'error'],
    ['Kernel: stopped: aio groups did not defuse; not escalating over armed groups', 'error'],
    ['Cleanup: oid restore check failed', 'error'],
    ['Cleanup: oid restore check failed: kernel r/w is not available and the oid state is not the original one', 'error'],
    ['Cleanup: pipe buffer was not cleared', 'error'],
    ['Cleanup: pipe buffer was not cleared: the master pipe fields written before the failure are still in place', 'error'],
    ['Cleanup: could not aim the victim at the master, leaving both armed', 'error'],
    ['Cleanup: could not release aio workers', 'error'],
    ['Cleanup: current process unavailable', 'error'],
    ['the ROP chain died: chain.run', 'error'],
    ['WATCHDOG: no reply from the ROP worker in 15000 ms at ps3_racers', 'error'],
    ['this run left no verdict, so a re-send in this session will refuse', 'warn'],
    ['the poops latch is already held for this session: ps1', 'warn'],
    ['this session already holds a krw handle, so the kernel has already been hit', 'warn'],
    ['payload has run for 600s and has not returned', 'error'],
    ['Cleanup: did not verify the kernel state: REBOOT the console', 'error'],
    ['the exploit finished, but its cleanup did not verify the kernel state -- no payloads will be sent and no krw handle is published. REBOOT the console before running the exploit again.', 'error'],
  ]) {
    const page = makePage();
    page.say('=== [2/3] poops.js ===', 'success');
    page.say(line, type);
    page.say('=== queue finished: 2/3 completed, 1 failed ===', 'error');
    assert.match(page.label(), /Reboot required/, 'expected a reboot demand for: ' + line);
    page.tick(60000);
    assert.equal(page.reloadCalls(), 0, 'a dirty run must never reload for: ' + line);
  }

  // 5. Dirty markers only count once the kernel payload has started: the same
  // wording before any kernel contact is a clean, retryable failure.
  {
    const page = makePage();
    page.say('ARW ready', 'success');
    page.say('=== [1/3] elfldr-check.js ===', 'success');
    page.say('Could not check whether the ELF loader is already running', 'error');
    page.say('=== queue stopped: Could not check whether the ELF loader is already running; 2 payload(s) skipped ===', 'error');
    // Nothing reached the kernel, so this reload spends the pre-kernel budget
    // and leaves the kernel retries untouched.
    assert.match(page.label(), /automatic retry 1 of 5/);
    assert.equal(page.retries(), null);
    page.tick(6000);
    assert.equal(page.reloadCalls(), 1);
    assert.equal(page.preKernelRetries(), '1');
  }

  // 6. A wedged pre-kernel stage (no log output at all) recovers by reload.
  {
    const page = makePage();
    page.say('[*] Starting WebKit exploit');
    page.tick(88000);
    assert.equal(page.reloadCalls(), 0, 'the watchdog must wait');
    page.tick(20000);
    assert.equal(page.reloadCalls(), 1);
    assert.equal(page.preKernelRetries(), '1');
    assert.equal(page.retries(), null, 'a wedged renderer must not spend a kernel retry');
  }

  // 6b. The WebKit retry loop is capped: 25 in-page attempts spend one page
  // retry on a fresh heap instead of spinning forever.
  {
    const page = makePage();
    page.say('[*] Starting WebKit exploit');
    for (let attempt = 1; attempt <= 24; attempt++)
      page.say('Retry: Heap placement failed attempt ' + attempt, 'log');
    page.tick(10000);
    assert.equal(page.reloadCalls(), 0, 'the budget must not fire before the cap');
    page.say('Retry: Heap placement failed attempt 25', 'log');
    assert.match(page.label(), /automatic retry 1 of 5/);
    page.tick(6000);
    assert.equal(page.reloadCalls(), 1);
    assert.equal(page.preKernelRetries(), '1');
    assert.equal(page.retries(), null, 'a WebKit cap must not spend a kernel retry');
  }

  // 6c. The budgets are independent in both directions: an exhausted kernel
  // budget still allows fresh-page recovery, and an exhausted pre-kernel
  // budget never blocks a kernel-phase retry.
  {
    const page = makePage();
    page.setRetries(3); // the kernel budget is already spent
    page.say('[*] Starting WebKit exploit');
    page.say('Retry: Heap placement failed attempt 25', 'log');
    assert.match(page.label(), /automatic retry 1 of 5/);
    page.tick(6000);
    assert.equal(page.reloadCalls(), 1);
    assert.equal(page.retries(), '3', 'the pre-kernel reload must not change the kernel count');
    assert.equal(page.preKernelRetries(), '1');
  }
  {
    const page = makePage();
    page.setPreKernelRetries(5); // the pre-kernel budget is spent
    page.say('[*] Starting WebKit exploit');
    page.tick(96000);
    assert.match(page.label(), /pre-kernel retry is not available/);
    page.tick(120000);
    assert.equal(page.reloadCalls(), 0);
    assert.equal(page.retries(), null, 'the kernel budget was never touched');
  }

  // 7. The watchdog is silent once the kernel payload has started: killing
  // the page mid-race is the one thing this script must never do.
  {
    const page = makePage();
    page.say('[*] Starting WebKit exploit');
    page.say('ARW ready', 'success');
    page.say('=== [2/3] poops.js ===', 'success');
    page.tick(300000);
    assert.equal(page.reloadCalls(), 0);
  }

  // 8. The retry budget: a fourth clean failure demands a human. The kaslr
  // throw never reaches the kernel, so rescue() still verifies a clean state.
  {
    const page = makePage();
    page.setRetries(3);
    page.say('=== [2/3] relapse.js ===', 'success');
    page.say('the exploit threw: kaslr: no routing reply', 'error');
    page.say('Cleanup: verified the kernel state was restored', 'success');
    page.say('=== queue finished: 2/3 completed, 1 failed ===', 'error');
    assert.match(page.label(), /Automatic retry is not available/);
    page.tick(120000);
    assert.equal(page.reloadCalls(), 0);
  }

  // 9. A payload overrun while autoload is in flight is dirty: the hijacked
  // worker is stuck inside a kernel syscall and a reload cannot help. Even a
  // late "sent" must not rescue that verdict -- or the latch behind it.
  {
    const page = makePage();
    page.say('=== [3/3] autoload.js ===', 'success');
    page.say('payload has run for 600s and has not returned', 'error');
    page.say('=== queue finished: 2/3 completed, 1 failed ===', 'error');
    assert.match(page.label(), /Reboot required/);
    page.say('Autoload: sent 123456 bytes of autoload.elf to elfldr.', 'success');
    assert.match(page.label(), /Reboot required/);
    assert.equal(page.kernelState(), 'dirty',
      'a late success must not erase the dirty verdict from the latch');
    page.tick(120000);
    assert.equal(page.reloadCalls(), 0);
  }

  // 10. A late success after a *clean* failure cancels a pending reload
  // instead of reloading over a transfer that did land. The kernel payload
  // left its cleanup verdict before autoload failed, which is what made the
  // first failure retryable.
  {
    const page = makePage();
    page.say('=== [2/3] relapse.js ===', 'success');
    page.say('Cleanup: verified the kernel state was restored', 'success');
    page.say('=== [3/3] autoload.js ===', 'success');
    page.say('ELF transfer failed after 0 bytes.', 'error');
    page.say('=== queue finished: 2/3 completed, 1 failed ===', 'error');
    assert.match(page.label(), /automatic retry 1 of 3/);
    page.tick(2000);
    page.say('Autoload: sent 123456 bytes of autoload.elf to elfldr.', 'success');
    assert.match(page.label(), /Autoload finished\./);
    assert.equal(page.state(), 'done');
    page.tick(120000);
    assert.equal(page.reloadCalls(), 0);
    assert.equal(page.retries(), null);
  }

  // 11. An already-running ELF loader is a success, not a retry.
  {
    const page = makePage();
    page.say('=== [1/3] elfldr-check.js ===', 'success');
    page.say('ELF loader is already running. Skipping the kernel exploit and autoload.', 'success');
    page.say('=== queue stopped: ELF loader is already accepting connections on 127.0.0.1:9021; 2 payload(s) skipped ===', 'info');
    assert.match(page.label(), /ELF loader already running/);
    assert.equal(page.state(), 'done');
    page.tick(120000);
    assert.equal(page.reloadCalls(), 0);
  }

  // 12. The kernel-state latch: 'inflight' while the kernel payload runs,
  // 'clean' once the ELF lands (even before the summary), and 'clean' at a
  // clean queue summary, so the next load's gate passes.
  {
    const page = makePage();
    page.say('[*] Starting WebKit exploit');
    page.say('ARW ready', 'success');
    page.say('=== [1/3] elfldr-check.js ===', 'success');
    page.say('=== [2/3] relapse.js ===', 'success');
    assert.equal(page.kernelState(), 'inflight');
    page.say('=== [3/3] autoload.js ===', 'success');
    page.say('Autoload: sent 123456 bytes of autoload.elf to elfldr.', 'success');
    assert.equal(page.kernelState(), 'clean');
    page.say('=== queue finished: 3/3 completed, 0 failed ===', 'success');
    assert.equal(page.kernelState(), 'clean');
  }

  // 13. A clean failure also leaves 'clean': the auto-retry reload is allowed
  // to boot again immediately. The verdict line is what authorises the retry.
  {
    const page = makePage();
    page.say('=== [2/3] relapse.js ===', 'success');
    page.say('the exploit stopped before kernel r/w was established', 'error');
    page.say('Cleanup: verified the kernel state was restored', 'success');
    page.say('=== queue finished: 2/3 completed, 1 failed ===', 'error');
    assert.equal(page.kernelState(), 'clean');
    assert.match(page.label(), /automatic retry 1 of 3/);
  }

  // 14. A dirty run records 'dirty', and a fresh load in the same browser
  // session must refuse to boot at all -- this is Relapse's missing latch.
  {
    const page = makePage();
    page.say('=== [2/3] relapse.js ===', 'success');
    assert.equal(page.kernelState(), 'inflight');
    page.say('Cleanup: failed', 'error');
    page.say('=== queue finished: 2/3 completed, 1 failed ===', 'error');
    assert.equal(page.kernelState(), 'dirty');
    assert.match(page.label(), /Reboot required/);

    const next = makePage({ kernelState: 'dirty' });
    await next.startup;
    assert(next.bootRefused(), 'the gate must refuse the boot after a dirty run');
    assert.match(next.label(), /Reboot required/);
    assert.equal(next.state(), 'error');
    next.tick(120000);
    assert.equal(next.reloadCalls(), 0, 'a refused boot must never reload');
  }

  // 15. A page that died mid-exploit leaves 'inflight'; the next load
  // refuses, and the refusal display is final.
  {
    const page = makePage({ kernelState: 'inflight' });
    await page.startup;
    assert(page.bootRefused(), 'the gate must refuse the boot after an interrupted run');
    assert.match(page.label(), /interrupted while the kernel exploit was in flight/);
    assert.equal(page.state(), 'error');
    page.say('anything at all', 'error');
    assert.match(page.label(), /interrupted while the kernel exploit was in flight/);
    page.tick(120000);
    assert.equal(page.reloadCalls(), 0);
  }

  // 16. The gate passes after a clean previous run and after a session
  // without any kernel work.
  {
    const page = makePage({ kernelState: 'clean' });
    await page.startup;
    assert.ifError(page.bootRefused());
    runSuccessFlow(page);
    page.tick(120000);
    assert.equal(page.reloadCalls(), 0);
    assert.equal(page.state(), 'done');

    const fresh = makePage();
    await fresh.startup;
    assert.ifError(fresh.bootRefused());
    runSuccessFlow(fresh);
    assert.equal(fresh.state(), 'done');
  }

  // 17. The Relapse network preflight stop is terminal, not retryable, and
  // leaves the latch clean (the kernel was never touched).
  {
    const page = makePage();
    page.say('=== [1/3] elfldr-check.js ===', 'success');
    page.say('Relapse needs a network interface with an address for its KASLR leak, and none is available.', 'error');
    page.say('=== queue stopped: Relapse requires an active network connection; none is available; 2 payload(s) skipped ===', 'error');
    assert.match(page.label(), /needs an active network connection/);
    assert.equal(page.state(), 'error');
    page.tick(120000);
    assert.equal(page.reloadCalls(), 0);
    assert.equal(page.kernelState(), 'clean');
  }

  // 18. A watchdog reload scheduled while the page was silent must be
  // cancelled -- and its spent attempt refunded -- the moment the kernel
  // payload starts: firing it mid-race is the one forbidden reload.
  {
    const page = makePage();
    page.say('[*] Starting WebKit exploit');
    page.tick(96000); // the watchdog arms its reload, the countdown is pending
    assert.equal(page.reloadCalls(), 0, 'the countdown must be pending');
    assert.equal(page.preKernelRetries(), '1');
    assert.equal(page.retries(), null, 'a watchdog reload must not spend a kernel retry');
    page.say('=== [2/3] relapse.js ===', 'success'); // the kernel payload starts
    assert.equal(page.preKernelRetries(), null, 'the cancelled countdown must refund its attempt');
    assert.equal(page.retries(), null, 'the kernel budget was never charged');
    page.tick(300000); // a long kernel run
    assert.equal(page.reloadCalls(), 0, 'a reload must never fire while the kernel exploit is in flight');
    // The refund left the full budget for a genuine failure afterwards.
    page.say('the exploit stopped before kernel r/w was established', 'error');
    page.say('Cleanup: verified the kernel state was restored', 'success');
    page.say('=== queue finished: 2/3 completed, 1 failed ===', 'error');
    assert.match(page.label(), /automatic retry 1 of 3/);
    assert.equal(page.retries(), '1');
    assert.equal(page.kernelState(), 'clean');
  }

  // 19. A kernel-phase failure without an explicit clean verdict is dirty:
  // Relapse failures used to fall through to 'clean' and auto-retry over a
  // kernel nobody vouched for.
  {
    const page = makePage();
    page.say('=== [2/3] relapse.js ===', 'success');
    page.say('the exploit stopped before kernel r/w was established', 'error');
    page.say('=== queue finished: 2/3 completed, 1 failed ===', 'error');
    assert.match(page.label(), /Reboot required/);
    assert.match(page.label(), /without a clean verdict/);
    assert.equal(page.kernelState(), 'dirty');
    page.tick(120000);
    assert.equal(page.reloadCalls(), 0);
  }

  // 20. A queue stop inside the kernel phase is only retryable with a
  // verdict, for the same reason as a failed summary.
  {
    const page = makePage();
    page.say('=== [2/3] relapse.js ===', 'success');
    page.say('=== queue stopped: relapse.js requested a stop mid-exploit; 1 payload(s) skipped ===', 'error');
    assert.match(page.label(), /Reboot required/);
    assert.equal(page.kernelState(), 'dirty');
    page.tick(120000);
    assert.equal(page.reloadCalls(), 0);
  }

  // 21. A late success must never rescue a dirty verdict: the run stays a
  // reboot demand in the display AND in the latch, and the retry budget is
  // not consumed.
  {
    const page = makePage();
    page.say('=== [2/3] relapse.js ===', 'success');
    page.say('Cleanup: did not verify the kernel state: REBOOT the console', 'error');
    page.say('=== [3/3] autoload.js ===', 'success');
    page.say('Autoload: sent 123456 bytes of autoload.elf to elfldr.', 'success');
    page.say('=== queue finished: 3/3 completed, 0 failed ===', 'success');
    assert.match(page.label(), /Reboot required/);
    assert.equal(page.kernelState(), 'dirty');
    assert.equal(page.retries(), null, 'a dirty run must not consume the retry budget');
    page.tick(120000);
    assert.equal(page.reloadCalls(), 0);
  }

  // 22. Poops' own verdict lines authorise retries: a lost race that cleaned
  // up after itself ("nothing was claimed") and a full pass whose krw
  // publication was skipped ("cleanup reported clean") both leave the latch
  // clean and the retry armed.
  {
    const page = makePage();
    page.say('=== [2/3] poops.js ===', 'success');
    page.say('nothing was claimed: see the rows above for where it stopped', 'warn');
    page.say('=== [3/3] autoload.js ===', 'success');
    page.say('The exploit did not complete; no ELF was sent.', 'error');
    page.say('=== queue finished: 2/3 completed, 1 failed ===', 'error');
    assert.match(page.label(), /automatic retry 1 of 3/);
    assert.equal(page.kernelState(), 'clean');
  }
  {
    const page = makePage();
    page.say('=== [2/3] poops.js ===', 'success');
    page.say('all executed checks passed and cleanup reported clean', 'success');
    page.say('no krw handle to publish: stage 5 never ran', 'warn');
    page.say('=== [3/3] autoload.js ===', 'success');
    page.say('The exploit did not complete; no ELF was sent.', 'error');
    page.say('=== queue finished: 2/3 completed, 1 failed ===', 'error');
    assert.match(page.label(), /automatic retry 1 of 3/);
    assert.equal(page.kernelState(), 'clean');
  }

  // 23. A failure before the kernel was touched vouches for itself
  // explicitly, so a fetch or setup failure stays a retryable clean failure.
  {
    const page = makePage();
    page.say('=== [2/3] relapse.js ===', 'success');
    page.say('could not fetch the elfldr/kexp binaries: the embedded data is corrupt.', 'error');
    page.say('the kernel was never touched, so there is nothing to clean', 'info');
    page.say('=== [3/3] autoload.js ===', 'success');
    page.say('The exploit did not complete; no ELF was sent.', 'error');
    page.say('=== queue finished: 2/3 completed, 1 failed ===', 'error');
    assert.match(page.label(), /automatic retry 1 of 3/);
    assert.equal(page.kernelState(), 'clean');
  }

  // 24. A late error line after the summary must not rewrite the final
  // verdict display; only a late success still matters after the queue ends.
  {
    const page = makePage();
    page.say('=== [2/3] relapse.js ===', 'success');
    page.say('Cleanup: verified the kernel state was restored', 'success');
    page.say('=== [3/3] autoload.js ===', 'success');
    page.say('ELF transfer failed after 0 bytes.', 'error');
    page.say('=== queue finished: 2/3 completed, 1 failed ===', 'error');
    assert.match(page.label(), /automatic retry 1 of 3/);
    page.say('payload threw: a late straggler error', 'error');
    assert.match(page.label(), /automatic retry 1 of 3/, 'a late error must not rewrite the verdict');
    page.tick(6000);
    assert.equal(page.reloadCalls(), 1);
  }

  // 25. The launch consent gate: with no stored choice the page asks before
  // anything runs; Run remembers the choice for the session and the chain
  // then proceeds normally, exactly as a fresh boot would.
  {
    const page = makePage({ consent: false });
    assert.ok(page.find('consentOverlay'), 'a fresh session must be asked for consent');
    assert.ok(page.find('consentRun'), 'the overlay must offer Run');
    assert.ok(page.find('consentExit'), 'the overlay must offer Exit');
    assert.match(page.label(), /Confirm the launch/);
    page.click('consentRun');
    await page.startup;
    assert.equal(page.consented(), '1', 'Run must remember the choice for the session');
    assert.ok(!page.find('consentOverlay'), 'the overlay must be gone after Run');
    assert.ifError(page.bootRefused());
    runSuccessFlow(page);
    page.tick(120000);
    assert.equal(page.state(), 'done');
    assert.equal(page.reloadCalls(), 0);
  }

  // 26. Exit refuses the boot: the startup script rejects -- the builder's
  // documented refusal -- so the module graph and the exploit never run, no
  // kernel state is recorded, nothing may reload, and the overlay's final
  // notice replaces the buttons.
  {
    const page = makePage({ consent: false });
    page.click('consentExit');
    await page.startup;
    assert.ok(page.bootRefused(), 'Exit must refuse the boot');
    assert.match(page.bootRefused().message, /launch declined/,
      'the refusal must name the decline');
    assert.match(page.label(), /Not launched/);
    assert.ok(page.find('consentDeclinedLine'), 'the final notice must replace the buttons');
    assert.equal(page.kernelState(), null, 'nothing ran, so no kernel state may exist');
    assert.equal(page.consented(), null, 'Exit must not remember consent');
    page.tick(120000);
    assert.equal(page.reloadCalls(), 0, 'a declined launch must never reload');
  }

  // 27. The latch gate runs before the consent gate: a dirty or interrupted
  // session is refused without asking the user to confirm a launch that will
  // not happen.
  {
    const page = makePage({ kernelState: 'dirty', consent: false });
    await page.startup;
    assert.ok(page.bootRefused(), 'the latch must refuse before consent is asked');
    assert.match(page.bootRefused().message, /reboot required/);
    assert.ok(!page.find('consentOverlay'), 'a refused boot must never show the consent screen');
    assert.equal(page.consented(), null);
  }

  // 28. A remembered consent never re-asks: the second load of a browser
  // session -- an automatic retry reload, or a relaunch of the app -- goes
  // straight to the chain, which is what keeps the retry countdown honest.
  {
    const page = makePage(); // default: the session already confirmed the launch
    await page.startup;
    assert.ok(!page.find('consentOverlay'), 'a remembered consent must not re-ask');
    assert.ifError(page.bootRefused());
    runSuccessFlow(page);
    assert.equal(page.state(), 'done');
  }

  // 29. Honesty after a failed ELF hand-over: an autoload transfer that died
  // after the loader was connected marks the session; a reload that finds
  // the loader already accepting connections must not say "nothing to do"
  // (nothing was loaded) -- it demands a reboot, keeps the latch clean and
  // never reloads again.
  {
    // The failing run: a clean kernel verdict, then the transfer dies.
    const prior = makePage();
    prior.say('=== [2/3] relapse.js ===', 'success');
    prior.say('Cleanup: verified the kernel state was restored', 'success');
    prior.say('=== [3/3] autoload.js ===', 'success');
    prior.say('ELF transfer failed after 4242 bytes.', 'error');
    prior.say('=== queue finished: 2/3 completed, 1 failed ===', 'error');
    assert.match(prior.label(), /automatic retry 1 of 3/,
      'the failing run itself is still a clean, retryable failure');
    assert.equal(prior.elfPartial(), '1',
      'the failed hand-over must be remembered by the next load');

    // The automatic retry reload: the loader is up, so elfldr-check stops
    // the queue and the page must tell the truth instead of "nothing to do".
    {
      const page = makePage({ elfPartial: true, kernelState: 'clean' });
      await page.startup;
      page.say('=== [1/3] elfldr-check.js ===', 'success');
      page.say('ELF loader is already running. Skipping the kernel exploit and autoload.', 'success');
      page.say('=== queue stopped: ELF loader is already accepting connections on 127.0.0.1:9021; 2 payload(s) skipped ===', 'info');
      assert.match(page.label(), /Nothing was loaded/);
      assert.equal(page.state(), 'error');
      assert.equal(page.kernelState(), 'clean',
        'the loader being up proves nothing touched the kernel this run');
      page.tick(120000);
      assert.equal(page.reloadCalls(), 0, 'no retry can complete this run');
      page.say('Autoload: sent 123456 bytes of autoload.elf to elfldr.', 'success');
      assert.match(page.label(), /Nothing was loaded/,
        'a late sent line must not rewrite the reboot demand');
    }

    // The same result through a plain relaunch of the app: the flag lives in
    // sessionStorage, so the honest message is not restricted to retries.
    {
      const page = makePage({ elfPartial: true, kernelState: 'clean' });
      await page.startup;
      page.say('=== [1/3] elfldr-check.js ===', 'success');
      page.say('ELF loader is already running. Skipping the kernel exploit and autoload.', 'success');
      page.say('=== queue stopped: ELF loader is already accepting connections on 127.0.0.1:9021; 2 payload(s) skipped ===', 'info');
      assert.match(page.label(), /Nothing was loaded/);
    }
  }

  // 30. A delivered autoload clears the honesty flag: a later already-running
  // stop (same session, payloads running since) is a real nothing-to-do.
  {
    const page = makePage({ elfPartial: true, kernelState: 'clean' });
    await page.startup;
    page.say('=== [1/3] elfldr-check.js ===', 'success');
    page.say('No ELF loader is accepting connections on port 9021. Continuing.', 'info');
    page.say('=== [2/3] poops.js ===', 'success');
    page.say('=== [3/3] autoload.js ===', 'success');
    page.say('Autoload: sent 123456 bytes of autoload.elf to elfldr.', 'success');
    // A success over the classic display only flips to 'done' at the summary;
    // with a pending reload there is no pending reload here, so it stays
    // 'running' until then.
    assert.equal(page.state(), 'running');
    page.say('=== queue finished: 3/3 completed, 0 failed ===', 'success');
    assert.equal(page.state(), 'done');
    assert.equal(page.elfPartial(), null,
      'the delivered autoload cleared the honesty marker');
  }

  // 31. A run that never sent anything leaves the flag alone: an already-
  // running stop after an unrelated failure (e.g. a pre-transfer fetch
  // error) is still an ordinary, truthful nothing-to-do.
  {
    const prior = makePage();
    prior.say('=== [2/3] relapse.js ===', 'success');
    prior.say('Cleanup: verified the kernel state was restored', 'success');
    prior.say('=== [3/3] autoload.js ===', 'success');
    prior.say('The exploit did not complete; no ELF was sent.', 'error');
    prior.say('=== queue finished: 2/3 completed, 1 failed ===', 'error');
    assert.match(prior.label(), /automatic retry 1 of 3/,
      'no transfer attempt means no honesty marker is needed');
    assert.equal(prior.elfPartial(), null,
      'a failure before any connection starts must not set the marker');

    const page = makePage({ kernelState: 'clean' });
    await page.startup;
    page.say('=== [1/3] elfldr-check.js ===', 'success');
    page.say('ELF loader is already running. Skipping the kernel exploit and autoload.', 'success');
    page.say('=== queue stopped: ELF loader is already accepting connections on 127.0.0.1:9021; 2 payload(s) skipped ===', 'info');
    assert.match(page.label(), /ELF loader already running/,
      'without a partial hand-over the message stays the classic one');
    assert.equal(page.state(), 'done');
  }

  // 32. The payload ELF prefetch: a split chain page fetches its autoload ELF
  // before the WebKit stage and hands the bytes to autoload.js, so the
  // payload never needs a network fetch after the kernel exploit.
  {
    const page = makePage();
    await page.startup;
    assert.equal(page.bootRefused(), null);
    assert.deepEqual(page.fetches(), ['wamphyre-autoload.elf']);
    assert.equal(page.payloadElfName(), 'wamphyre-autoload.elf');
    assert.ok(page.payloadElf() instanceof ArrayBuffer);
    assert.equal(page.payloadElf().byteLength, 0x1000);
  }

  // 33. An embedded page (the PC setup host) skips the prefetch entirely:
  // its ELF is served inline after the exploit, exactly as before.
  {
    const page = makePage({ embeddedBinaries: { 'wamphyre-autoload.elf': 'aGVsbG8=' } });
    await page.startup;
    assert.equal(page.bootRefused(), null);
    assert.deepEqual(page.fetches(), [], 'an embedded ELF must not be fetched over the network');
    assert.equal(page.payloadElf(), null);
  }

  // 34. A page without an autoload payload never prefetches anything.
  {
    const page = makePage({ standalone: { payloadCount: 2, payloadNames: ['elfldr-check.js', 'relapse.js'], payloads: [
      { name: 'elfldr-check.js', path: '/repo/payloads/elfldr-check.js', args: ['relapse'] },
      { name: 'relapse.js', path: '/repo/payloads/relapse.js', args: [] },
    ] } });
    await page.startup;
    assert.equal(page.bootRefused(), null);
    assert.deepEqual(page.fetches(), []);
  }

  // 35. A prefetch that still fails after all five attempts never reaches the
  // WebKit stage, but it is not terminal: nothing touched the kernel, so it
  // schedules the pre-kernel automatic retry with its visible countdown and
  // spends one pre-kernel attempt.
  for (const mode of ['fail', 'reject', 'garbage']) {
    const page = makePage({ elfFetch: mode });
    // Each attempt waits on a timer, and the next fetch only starts once the
    // previous rejection has unwound: advance the fake clock and let the
    // promise chain run, one attempt per round.
    for (let step = 0; step < 20 && !page.bootRefused(); step++) {
      page.tick(1000);
      await new Promise(resolve => setImmediate(resolve));
    }
    await page.startup;
    assert(page.bootRefused(), 'a broken ELF cache entry must stop boot for ' + mode);
    assert.equal(page.fetches().length, 5, 'five attempts for ' + mode);
    assert.match(page.label(), /could not be loaded from the console cache/);
    assert.match(page.label(), /automatic retry 1 of 5/);
    assert.equal(page.state(), 'retry');
    assert.equal(page.preKernelRetries(), '1');
    assert.equal(page.retries(), null);
    assert.equal(page.kernelState(), null, 'nothing touched the kernel');
    page.tick(6000);
    assert.equal(page.reloadCalls(), 1, 'the failed prefetch must retry automatically for ' + mode);
  }

  // 35b. A transient cache hiccup is tolerated inside the same page: a later
  // attempt succeeds, the boot proceeds, and no retry budget is spent.
  {
    const page = makePage({ elfFetchFailures: 2 });
    let settled = false;
    page.startup.then(() => { settled = true; });
    for (let step = 0; step < 12 && !settled; step++) {
      page.tick(1000);
      await new Promise(resolve => setImmediate(resolve));
    }
    await page.startup;
    assert.ifError(page.bootRefused());
    assert.equal(page.fetches().length, 3, 'the third prefetch attempt must succeed');
    assert.equal(page.payloadElfName(), 'wamphyre-autoload.elf');
    assert.ok(page.payloadElf() instanceof ArrayBuffer);
    assert.equal(page.preKernelRetries(), null);
    assert.equal(page.kernelState(), null);
  }

  // 35c. With the pre-kernel retry budget exhausted, a failed prefetch is
  // terminal and demands a manual relaunch instead of reloading forever.
  {
    const page = makePage({ elfFetch: 'fail' });
    page.setPreKernelRetries(5);
    for (let step = 0; step < 20 && !page.bootRefused(); step++) {
      page.tick(1000);
      await new Promise(resolve => setImmediate(resolve));
    }
    await page.startup;
    assert(page.bootRefused());
    assert.equal(page.fetches().length, 5);
    assert.match(page.label(), /could not be loaded from the console cache/);
    assert.match(page.label(), /pre-kernel retry is not available/);
    assert.equal(page.state(), 'error');
    assert.equal(page.preKernelRetries(), '5');
    assert.equal(page.retries(), null);
    page.tick(120000);
    assert.equal(page.reloadCalls(), 0);
  }

  // 36. The dirty latch still refuses instantly, without spending a fetch.
  {
    const page = makePage({ kernelState: 'dirty', elfFetch: 'fail' });
    await page.startup;
    assert(page.bootRefused());
    assert.deepEqual(page.fetches(), [], 'the latch fires before the prefetch');
  }

  console.log('Retry orchestrator checks passed: clean failures auto-retry within budget, dirty failures demand a reboot, the pre-kernel watchdog recovers a wedged page, the kernel phase is never interrupted, the kernel-state latch gates every reload, a kernel-phase failure needs an explicit clean verdict to be retryable, the launch consent gate asks before anything runs, a failed ELF prefetch retries through the pre-kernel budget, and an already-running loader after a failed hand-over tells the truth.');
})().catch(error => { console.error(error); process.exitCode = 1; });
