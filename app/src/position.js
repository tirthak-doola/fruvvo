'use strict';
// Where the panel opens: right next to the icon. Under it in the Mac menu bar,
// above it on a bottom Windows taskbar, beside it if the taskbar is on a side.

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(v, hi));
}

// icon: tray icon bounds ({x, y, width, height}, all 0 when unknown)
// workArea / screen: the display's usable area and full bounds
function panelPosition({ icon, workArea: wa, screen, size, isMac, gap = 6 }) {
  const { width: w, height: h } = size;
  const known = icon && (icon.width > 0 || icon.height > 0);
  let x;
  let y;
  if (!known) {
    x = wa.x + wa.width - w - 12;
    y = isMac ? wa.y + gap : wa.y + wa.height - h - 12;
  } else if (icon.x + icon.width <= wa.x + 2) {
    x = wa.x + gap; // taskbar on the left
    y = icon.y + icon.height / 2 - h / 2;
  } else if (icon.x >= wa.x + wa.width - 2) {
    x = wa.x + wa.width - w - gap; // taskbar on the right
    y = icon.y + icon.height / 2 - h / 2;
  } else {
    x = icon.x + icon.width / 2 - w / 2;
    const iconIsLow = icon.y + icon.height / 2 > screen.y + screen.height / 2;
    y = iconIsLow ? icon.y - h - gap : icon.y + icon.height + gap;
  }
  return {
    x: Math.round(clamp(x, wa.x + gap, wa.x + wa.width - w - gap)),
    y: Math.round(clamp(y, wa.y + gap, wa.y + wa.height - h - gap)),
  };
}

module.exports = { panelPosition };
