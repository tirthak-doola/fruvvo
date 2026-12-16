'use strict';
// Opens a Terminal (Mac) or PowerShell (Windows) window that runs
// `claude auth login`, so you can sign in to Claude without typing anything.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const DONE = 'Done. You can close this window and go back to Fruvvo.';
const START = 'Signing you in to Claude. Your browser will open in a moment.';

function shQuote(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

// Mac: write a small .command file and open it; Terminal runs it.
function macScript(bin) {
  return [
    '#!/bin/bash',
    'clear',
    `echo ${shQuote(START)}`,
    'echo',
    `${shQuote(bin.file)} auth login`,
    'echo',
    `echo ${shQuote(DONE)}`,
    '',
  ].join('\n');
}

function windowsCommand(bin) {
  const run = bin.viaNode
    ? `$env:ELECTRON_RUN_AS_NODE='1'; & ${psQuote(bin.file)} ${bin.prefix.map(psQuote).join(' ')} auth login`
    : `& ${psQuote(bin.file)} auth login`;
  return `Write-Host ${psQuote(START)}; Write-Host ''; ${run}; Write-Host ''; Write-Host ${psQuote(DONE)}`;
}

async function openSignIn({ bin, platform = process.platform, scratchDir, openPath, env }) {
  if (!bin) return { ok: false, error: 'not-found' };
  if (platform === 'darwin') {
    fs.mkdirSync(scratchDir, { recursive: true });
    const file = path.join(scratchDir, 'Sign in to Claude.command');
    fs.writeFileSync(file, macScript(bin), { mode: 0o755 });
    fs.chmodSync(file, 0o755);
    const err = await openPath(file);
    return err ? { ok: false, error: err } : { ok: true };
  }
  if (platform === 'win32') {
    const child = spawn('powershell.exe', ['-NoProfile', '-NoExit', '-Command', windowsCommand(bin)], {
      detached: true, stdio: 'ignore', windowsHide: false, env,
    });
    child.unref();
    return { ok: true };
  }
  return { ok: false, error: 'unsupported' };
}

module.exports = { openSignIn, macScript, windowsCommand, shQuote, psQuote };
