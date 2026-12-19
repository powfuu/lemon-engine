(() => {
  const pending = new Map();
  let deliver;
  window.lemonReady = (callback) => {
    deliver = callback;
    for (const patch of pending.values()) deliver(patch);
    pending.clear();
    parent.postMessage("[LemonReady]", "*");
  };
  window.addEventListener("message", ({ source, data }) => {
    if (source !== parent || parent === window || data?.type !== "lemon-patch") return;
    const patch = JSON.stringify({ path: data.path, source: data.source });
    if (deliver) deliver(patch);
    else pending.set(data.path, patch);
  });
})();
