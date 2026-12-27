// Phase 11A: never trigger the browser clipboard permission prompt automatically.
// Silent clipboard reads are only allowed when the permission is already 'granted'.

export async function getClipboardReadState(nav = globalThis.navigator) {
  if (!nav?.permissions?.query) return 'unsupported';
  try {
    const perm = await nav.permissions.query({ name: 'clipboard-read' });
    const state = perm?.state;
    return state === 'granted' || state === 'prompt' || state === 'denied' ? state : 'unsupported';
  } catch {
    return 'unsupported';
  }
}

export async function canSilentlyReadClipboard(nav = globalThis.navigator) {
  if (!nav?.clipboard?.readText) return false;
  return (await getClipboardReadState(nav)) === 'granted';
}

export async function silentReadClipboard(nav = globalThis.navigator) {
  if (!(await canSilentlyReadClipboard(nav))) return null;
  try {
    return await nav.clipboard.readText();
  } catch {
    return null;
  }
}
