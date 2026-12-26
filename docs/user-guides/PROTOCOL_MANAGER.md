# Protocol Manager & Structured Wet-Lab Protocols

CodeXomics includes a structured **Protocol Manager** that pairs commercial wet-lab reagent kits, enzyme systems, and custom lab SOPs directly with Primer Designer, [Autonomous Molecular Cloning](MOLECULAR_CLONING.md), Project Manager, and Workspace Chat.

## Built-In Kit Catalog (29 Protocols Across 6 Categories)

Built-in protocols ship as read-only YAML definitions under `src/data/protocols/` and cover common benchtop workflows from NEB, Vazyme, Takara, Thermo Fisher, Agilent, and TransGen:

| Category | Built-In Kits | Examples |
| --- | --- | --- |
| **PCR Polymerases** (`pcr_polymerase`) | 7 | NEB Q5 2X Master Mix, NEB Phusion HF, NEB OneTaq 2X, Vazyme Phanta Max (P525), Takara PrimeSTAR Max, Thermo DreamTaq Green, TransGen FastPfu |
| **Cloning & Assembly Kits** (`cloning_assembly`) | 10 | NEBuilder HiFi (E2621), NEB Gibson Assembly (E2611), NEB Golden Gate BsaI-HFv2 / BsmBI-v2, Takara In-Fusion Snap, Vazyme ClonExpress II (C112) / MultiS (C113) / Ultra (C115), Gateway BP & LR Clonase II |
| **Restriction & Ligation** (`restriction_digest`) | 4 | NEB rCutSmart + T4 Ligation, NEB Instant Sticky-end Ligase, Thermo FastDigest + T4 Ligation, Takara QuickCut + T4 Ligation |
| **Site-Directed Mutagenesis** (`mutagenesis`) | 3 | NEB Q5 SDM KLD (E0554), Vazyme Mut Express II (C214), Agilent QuikChange Lightning |
| **CRISPR & Oligo Cloning** (`crispr_oligo`) | 1 | CRISPR sgRNA Oligo Annealing + BbsI Golden Gate |
| **Transformation & Screening** (`transformation_screening`) | 4 | *E. coli* DH5α Heat Shock, *E. coli* Electroporation, Colony PCR (2X Taq), Sanger Sequencing Prep |

## Lab Presets & Custom User Protocols

- **Active Lab Presets**: Choose a built-in suite (such as **NEB Standard Cloning Suite** or **Vazyme Routine Lab Suite**) or define your own preset mapping each workflow category to your lab's preferred kit.
- **Custom Protocols**: Clone any built-in kit or create a new custom protocol in the Protocol Manager UI (or with `save_custom_protocol`). User protocols are saved as validated YAML files under `<userData>/protocols/` and never overwrite built-in entries.
- **Deterministic Recipe Calculator**: `ProtocolRecipeEvaluator` computes reagent volumes, DNA mass/pmol stoichiometries, PCR annealing temperatures, and extension times from kit rules rather than relying on LLM arithmetic.

## Design-Time Integration

- **Primer Designer & Molecular Cloning**: When designing primers or running `design_and_verify_cloning` / `export_cloning_protocol`, CodeXomics applies the active lab preset (or explicit protocol IDs) so overlap lengths, annealing temperatures, thermocycling profiles, and bench-ready reaction tables match the kits on your bench.
- **Project Manager Versioned References**: In Project Manager, you can insert **versioned protocol references** (`id`, `version`, `source`) into a project's manifest so collaborators know exactly which kit version was used without duplicating protocol definitions into `.prj.GAI`.

## Referencing Protocols & Project Files with `@` in Workspace Chat

In Workspace Chat, type `@` (or click the **+** button beside the input box) to open the inline reference picker:

- **Protocols**: Reference any built-in or user protocol by name, vendor, or catalog number.
- **Linked Project Files**: Reference files linked to the active project.

Workspace Chat sends only whitelisted bibliographic/catalog metadata (such as protocol ID, version, vendor, and catalog number, or linked file catalog references). Selecting a reference in the composer **never** changes your active lab preset, alters your selected workspace tab scope, or silently transmits unrequested file bytes.

## AI Tools (`protocol_management`)

All five protocol tools are available in ChatBox, MCP (`tools` mode), and the [Command-Line Interface](CLI.md):

| Tool | Purpose |
| --- | --- |
| `list_protocols` | Search and filter built-in and user protocols by category, vendor, favorites, or query |
| `get_protocol` | Retrieve a protocol's full structured definition, reaction components, and cycling parameters |
| `select_experiment_protocols` | Resolve the recommended or active preset protocols for a cloning or PCR workflow |
| `calculate_protocol_mix` | Deterministically calculate reaction mix volumes, template/insert masses, and master mixes |
| `save_custom_protocol` | Validate and save a custom user protocol to `<userData>/protocols/` |

## Built-In Protocol Skills & Experiment Catalogs

CodeXomics ships two read-only built-in skills for working with the protocol library:

- **`protocol_catalog`**: Searches the live library via `list_protocols` and distinguishes built-in kits from user copies by catalog metadata.
- **`protocol_reference_audit`**: Checks saved protocol IDs or active preset references against the current catalog.

For lab-specific collections of related experiments, see [Agent Skills — Read-only experiment catalogs](../developer-guides/AGENT_SKILLS.md#read-only-experiment-catalogs).
