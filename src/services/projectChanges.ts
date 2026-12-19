const changes = new EventTarget();

export function notifyProjectChange(root: string) {
  changes.dispatchEvent(new CustomEvent("changed", { detail: root }));
}

export function onProjectChange(listener: (root: string) => void) {
  const handler = (event: Event) => listener((event as CustomEvent<string>).detail);
  changes.addEventListener("changed", handler);
  return () => changes.removeEventListener("changed", handler);
}
