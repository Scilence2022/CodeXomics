'use strict';

function record(name, middle) {
  return [
    'LOCUS       ' + name + ' 24 bp DNA linear',
    'DEFINITION  Original ' + name + '.',
    'COMMENT     Source note ' + name,
    'FEATURES             Location/Qualifiers',
    '     source          1..24',
    '                     /organism="synthetic construct"',
    '                     /mol_type="other DNA"',
    '     misc_feature    2..5',
    '                     /note="left"',
    '     ' + middle.padEnd(16) + '8..12',
    '                     /note="middle"',
    '     misc_feature    15..18',
    '                     /note="right"',
    'ORIGIN',
    '        1 ' + 'a'.repeat(24),
    '//',
    '',
  ].join('\n');
}

function summarize(features) {
  return features.filter(f => f.type !== 'source').map(f => [f.type, f.location, f.qualifiers.note]);
}

module.exports = { record, summarize };
