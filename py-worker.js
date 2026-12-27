/* Python Kitchen engine worker.
   Loads Pyodide (real CPython compiled to WebAssembly) off the main thread, so a
   runaway loop can never freeze the page: the page simply terminates this worker
   and starts a fresh one. harness.py does the actual running and recording. */
const PYODIDE_VERSION = "0.26.4";
const PYODIDE_BASE = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

let runFn = null;

const ready = (async () => {
  importScripts(PYODIDE_BASE + "pyodide.js");
  const pyodide = await loadPyodide({ indexURL: PYODIDE_BASE });
  const res = await fetch("harness.py", { cache: "no-cache" });
  if (!res.ok) throw new Error("Couldn't load harness.py (" + res.status + ")");
  pyodide.runPython(await res.text());
  runFn = pyodide.globals.get("pk_run");
  const version = pyodide.runPython("import sys; sys.version.split()[0]");
  postMessage({ type: "ready", version: String(version) });
})().catch((err) => {
  postMessage({ type: "fail", msg: String((err && err.message) || err) });
});

/* Sends output to the page while the code is still running. The first few hundred
   pieces go straight away; after that they're bundled every 25ms, so a loop that
   prints thousands of lines doesn't flood the page. */
function streamer(id) {
  let sent = 0, last = 0, bundle = [];
  return (kind, a, b) => {
    bundle.push(kind === "in" ? [kind, a, b] : [kind, a]);
    const now = performance.now();
    if (++sent > 400 && now - last < 25) return;
    postMessage({ type: "part", id, parts: bundle });
    bundle = []; last = now;
  };
}

onmessage = async (e) => {
  const { id, code, inputs } = e.data || {};
  try {
    await ready;
    if (!runFn) throw new Error("The Python engine isn't ready.");
    const res = runFn(String(code), JSON.stringify(inputs || []), streamer(id));
    postMessage({ type: "result", id, res: String(res) });
  } catch (err) {
    postMessage({
      type: "result", id,
      res: JSON.stringify({ out: "", log: [], error: { type: "EngineError", msg: String((err && err.message) || err), line: null } }),
    });
  }
};
