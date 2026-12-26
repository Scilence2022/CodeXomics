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

## Install a read-only catalog

The six templates here remain inactive. To use a completed copy, keep
`experiment_catalog: true` in its YAML frontmatter. Add this flag to copies of the
older template before installing them. Use an unquoted boolean. Set a unique `name`,
a description, and a quoted version string. Save the file as `<name>.md` directly
in the user skills folder (Settings → Skills → Open Folder), then press Reload.

Keep the English field labels and heading levels from the template. Titles may use any
language. Put each `- Experiment ID: record_one` in the list immediately under its
level-three title. IDs must be unique within the parent, start with a lowercase ASCII
letter or digit and use only lowercase letters, digits, underscores or hyphens (1–64
characters). Missing or duplicate IDs prevent the catalog from being opened.

## Inheritance

Each record inherits the parent's category, tags and skill version. Use the optional
**Protocol references** table in **Shared information** for references shared by
default. The child table replaces all parent rows with the same exact protocol ID.
Other parent rows remain. An empty child table inherits every parent row. Use a separate
row for each version you want to keep. The `inherited` flag shows where each row came from.

## Read a record

In Settings → Skills, expand the catalog and then a record. ChatBox uses the same lookup
through `get_skill`. For a catalog named `archive`, these requests list the entries and
inspect one record respectively.

```json
{"skill_id": "archive"}
```

```json
{"skill_id": "archive", "experiment_id": "record_one"}
```

Only the parent appears in the skill index. The main process reads the single Markdown
file to locate sections. The first request returns only child IDs and titles. The second
returns the selected record and its effective references. Reload after editing the file
to refresh both caches. Disabling the parent also disables every child.

Narrative sections and notes stay in the file. Catalog lookups neither return executable
workflows nor check the referenced IDs against the current protocol library.
