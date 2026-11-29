'use strict';
// @ts-check

/**
 * Split a command line typed into the in-app console the way a POSIX shell
 * would for simple input: whitespace separates words, single quotes are
 * literal, double quotes allow \" and \\, and a backslash outside quotes
 * escapes the next character. No variables, globs or pipes: the console runs
 * one `codexomics` command, never a shell.
 */
function tokenizeCommandLine(line) {
  const text = String(line ?? '');
  const words = [];
  let current = '';
  let inWord = false;
  let quote = null;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quote === "'") {
      if (char === "'") quote = null;
      else current += char;
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = null;
      else if (char === '\\' && (text[i + 1] === '"' || text[i + 1] === '\\')) {
        current += text[i + 1];
        i += 1;
      } else current += char;
      continue;
    }
    if (/\s/.test(char)) {
      if (inWord) {
        words.push(current);
        current = '';
        inWord = false;
      }
      continue;
    }
    inWord = true;
    if (char === "'" || char === '"') quote = char;
    else if (char === '\\' && i + 1 < text.length) {
      current += text[i + 1];
      i += 1;
    } else current += char;
  }

  if (quote) throw new Error(`Unterminated ${quote === '"' ? 'double' : 'single'} quote`);
  if (inWord) words.push(current);
  return words;
}

/** Quote one argument for a POSIX shell, leaving plain words bare. */
function quoteShellArgument(argument) {
  const value = String(argument);
  if (value !== '' && /^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function formatShellCommand(argv, program = 'codexomics') {
  return [program, ...argv].map(quoteShellArgument).join(' ');
}

module.exports = { tokenizeCommandLine, quoteShellArgument, formatShellCommand };
