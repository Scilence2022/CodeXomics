# Experiment skill templates

Start with a category, write each distinct experiment as a section, and link the relevant
protocol records by ID. A category is a starting point for organizing the library. It can
describe a product family or cover several experiments.

## Choose a parent template

| Protocol category | Template |
| --- | --- |
| PCR Polymerases | [pcr_polymerase](pcr_polymerase.md) |
| Cloning & Assembly Kits | [cloning_assembly](cloning_assembly.md) |
| Restriction & Ligation | [restriction_digest](restriction_digest.md) |
| Site-Directed Mutagenesis | [mutagenesis](mutagenesis.md) |
| CRISPR & Oligo Cloning | [crispr_oligo](crispr_oligo.md) |
| Transformation & Screening | [transformation_screening](transformation_screening.md) |

The category IDs come from [the protocol schema](../../../../src/shared/protocol-schema.js).
Keep working copies outside the skill registry while drafting.

## Organize the draft

1. Copy a parent template. Define its scope and write shared information once. Keep the
   category ID stable so it matches the library. The skill name is a separate identifier.
2. Paste [the experiment section](EXPERIMENT.md) under **Experiments** for each distinct
   experiment. Replace the heading and choose a stable experiment ID within the parent.
   Use the same section for alternate names.
3. Add one row per referenced protocol. Use the exact library ID and its recorded version.
   Use `builtin` or `user` for the source. A user copy has its own ID. When only a vendor
   or version changes, add a reference row to the existing experiment.
4. If an experiment spans categories, keep its full description in one parent and link
   to that section from the others. Check for overlap with existing skills before adding
   another one.

## What ChatBox sees

These files are inactive drafts. They add no prompt entries. The parent uses native skill
frontmatter with empty workflow fields. The child is a Markdown section inside that document.
CodeXomics reads a registered skill as one document, with no automatic inheritance or
separate discovery of its sections. The reference table records provenance and does not
resolve or apply protocols automatically.
