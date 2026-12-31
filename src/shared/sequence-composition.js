// Pure sequence input. Region tools separately report percentages over the full interval.
function sequenceComposition(sequence) {
  if (typeof sequence !== 'string' || !sequence.trim()) throw new Error('Sequence is required');
  let gcCount = 0;
  let atCount = 0;
  let ambiguousBases = 0;
  for (const base of sequence.toUpperCase()) {
    if (base === 'G' || base === 'C') gcCount++;
    else if ('ATU'.includes(base)) atCount++;
    else if ('RYSWKMBDHVN'.includes(base)) ambiguousBases++;
    else if (!/\s/.test(base)) throw new Error('Expected an IUPAC nucleotide sequence');
  }
  const validBases = gcCount + atCount;
  if (!validBases) throw new Error('No unambiguous bases for GC calculation');
  return {
    gcContent: (gcCount / validBases) * 100,
    gcCount, atCount, validBases, ambiguousBases, length: validBases + ambiguousBases,
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = sequenceComposition;
if (typeof window !== 'undefined') window.sequenceComposition = sequenceComposition;
