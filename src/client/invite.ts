/**
 * Inviting friends: a link that opens the game straight into your room
 * (…/square-shooter/#golf/ABCD), copied to the clipboard, or handed to the phone's share sheet.
 */

export type InviteGame = 'golf' | 'shooter';

export const inviteUrl = (game: InviteGame, code: string) => `${location.origin}${location.pathname}#${game}/${code}`;

/** A room code in the address (#golf/ABCD), if there is one. */
export function inviteFromHash(): { game: InviteGame; code: string } | null {
  const m = /^#(golf|shooter)\/([A-Za-z0-9]{4,6})$/.exec(location.hash);
  return m ? { game: m[1] as InviteGame, code: m[2].toUpperCase() } : null;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // (older browsers, or no clipboard permission): the old way
    const t = document.createElement('textarea');
    t.value = text;
    t.style.position = 'fixed';
    t.style.opacity = '0';
    document.body.appendChild(t);
    t.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    t.remove();
    return ok;
  }
}

const touch = () => 'ontouchstart' in window || navigator.maxTouchPoints > 0;
/** the phone's share sheet is on offer (we prefer it there) */
export const canShare = () => typeof navigator.share === 'function' && touch();

/**
 * Copy (or share) the invite link or just the code. The button that was pressed says how it
 * went for a moment ("Copied!").
 */
export async function invite(game: InviteGame, code: string, what: 'link' | 'code', button?: HTMLElement | null) {
  if (!code) return;
  const url = inviteUrl(game, code);
  const label = game === 'golf' ? 'golf' : 'Square Shooter';
  let done = false;
  if (what === 'link' && canShare()) {
    try {
      await navigator.share({ title: `Join my ${label} game`, text: `Join my ${label} game (room ${code})`, url });
      return;
    } catch {
      // (cancelled, or not allowed): fall back to copying
    }
  }
  done = await copyText(what === 'link' ? url : code);
  if (!button) return;
  const was = button.textContent;
  button.textContent = done ? 'Copied!' : 'Copy failed';
  setTimeout(() => {
    if (button.textContent === 'Copied!' || button.textContent === 'Copy failed') button.textContent = was;
  }, 1500);
}
