# Autonomous Molecular Cloning & In-Silico Verification

CodeXomics includes an end-to-end closed-loop molecular cloning engine that plans a cloning strategy, designs 5′-tailed primers or annealed oligos, independently simulates every enzymatic reaction in silico, verifies the resulting construct across **6 deterministic quality gates**, automatically repairs design failures from simulation feedback, and exports bench-ready wet-lab protocols and diagnostic gels.

## Closed-Loop Architecture

```mermaid
flowchart LR
    A["1. Strategy Planner<br/>(Vector MCS, cutters, essential markers)"] --> B["2. Primer & Oligo Designer<br/>(5' tails, dimer/hairpin QC)"]
    B --> C["3. Independent In-Silico Simulator<br/>(PCR, Digest, Golden Gate, Gibson, SDM, Oligo)"]
    C --> D["4. 6-Gate Verification Engine<br/>(Structure, Frame, PCR, Fidelity, Features, Gel)"]
    D -->|PASS| E["5. Artifact Store & Outputs<br/>(constructId, Plasmid View, Multi-Lane Gel, Bench Protocol)"]
    D -->|FAIL / Repairable WARN| F["Feedback Auto-Refiner<br/>(Switch enzymes, domesticate, pad frame, shift overlap, escalate)"]
    F --> B
```

Every construct produced by `design_and_verify_cloning` or `simulate_cloning` is stored in the session `CloningArtifactStore` (with optional sidecar persistence) under a deterministic `constructId` (`cst_*`) and SHA-256 checksum. Agents pass `constructId` between tools rather than editing multi-kilobase DNA strings in prose.

## Supported Cloning Workflows

| Mode | Method Parameter | What Is Simulated & Verified |
| --- | --- | --- |
| **Single-Insert Restriction** | `restriction_insertion` | Vector double digest, 5′-tailed PCR amplification, sticky-end compatibility, directional ligation, marker-aware backbone selection |
| **Seamless Overlap Assembly** | `nebuilder`, `gibson`, `in_fusion` | Linearized vector, homology-tailed PCR, overlap Tm & ssDNA hairpin QC, circular overlap assembly |
| **Golden Gate (Type IIS)** | `golden_gate` | 2-part or 2–8 part multi-fragment `BsaI`/`BsmBI`/`BbsI`/`SapI`/`PaqCI` assembly, automatic part ordering, orthogonal 4-bp overhang fidelity scoring, automatic synonymous domestication of internal sites |
| **Site-Directed Mutagenesis** | `mutagenesis` | Q5 exponential PCR mutagenesis from nucleotide coordinates or amino-acid shorthand (e.g. `K42A`), exact circular mutant sequence equivalence check |
| **Oligo Duplex Annealing (CRISPR sgRNA / Linker)** | `oligo_annealing` | Vector digestion (`BbsI`/`BsmBI` or dual-enzyme), optional `5′-G` prepending for U6/H1 Pol III promoters, duplex annealing + sticky-end compatibility + circular ligation |
| **Gateway Recombination** | `gateway_bp`, `gateway_lr` | `attB1`/`attB2`-tailed PCR + BP recombination into pDONR Entry Clones, and LR recombination into pDEST Expression Clones with Proteinase K & PEG-purification wet-lab protocols |
| **Automatic Selection** | `auto` | Profiles the vector and insert, selects the highest-scoring feasible method, and escalates to NEBuilder HiFi if restriction cloning cannot satisfy all constraints |

## Six Deterministic Verification Gates

1. **G1 — Structure & Reading Frame**: Confirms expected topology (`circular`/`linear`), checks for premature stop codons and junction frameshifts (`FRAMESHIFT_AT_JUNCTION`, `PREMATURE_STOP_CODON`), and verifies exact translated protein identity when `expectedProtein` is provided.
2. **G2 — PCR Specificity & Off-Target Screening**: Independently simulates forward + reverse PCR on the template and rejects off-target amplicons (`OFF_TARGET_AMPLICON`) and single-primer self-priming (`SELF_PRIMING_AMPLICON`).
3. **G3 — Primer & Junction Thermodynamics**: Checks 3′-end hairpins, self-dimers, hetero-dimers, annealing Tm mismatch, and overlap junction Tm / ssDNA hairpins.
4. **G4 — Digest & Ligation Fidelity**: Detects internal enzyme sites (`INTERNAL_ENZYME_SITE`, `INTERNAL_TYPE_IIS_SITE`), residual Type IIS sites, palindromic or duplicate Golden Gate overhangs, and non-directional / vector self-ligation risks.
5. **G5 — Feature & Essential Backbone Integrity**: Confirms plasmid replication origins (`rep_origin`) and antibiotic selection markers survive intact on the selected backbone fragment.
6. **G6 — Diagnostic Digest & Gel Distinguishability**: Recommends an optimal diagnostic restriction digest and verifies that recombinant construct bands are clearly resolvable from the empty vector on an agarose gel.

## Automatic Feedback-Driven Refinement

When any verification gate fails or raises a repairable warning, `ClosedLoopRefiner` parses structured diagnostic codes and applies deterministic repairs before re-simulating (up to `maxIterations`):

- `INTERNAL_ENZYME_SITE` / `NON_DIRECTIONAL_RISK` → switches to the next compatible directional MCS enzyme pair, applies synonymous domestication (`domesticate_sequence`), or escalates to NEBuilder HiFi.
- `INTERNAL_TYPE_IIS_SITE` / `RESIDUAL_TYPE_IIS_SITE` → domesticates internal `BsaI`/`BsmBI`/`BbsI` sites using host-preferred synonymous codons while preserving 100% amino-acid identity, or switches Type IIS enzyme.
- `PALINDROMIC_OVERHANG` / `LOW_GG_FIDELITY` → replaces weak overhangs with orthogonal high-fidelity 4-bp overhang sets.
- `FRAMESHIFT_AT_JUNCTION` / `PREMATURE_STOP_CODON` → inserts exact 1-bp or 2-bp 5′ frame pads or strips native terminal stop codons for C-terminal fusions.
- `OVERLAP_TM_LOW` / `OVERLAP_TM_HIGH` / `OVERLAP_HAIRPIN_CRITICAL` → adjusts homology arm length or slides the junction coordinate to break secondary structure.
- `OFF_TARGET_AMPLICON` / `PRIMER_DIMER_RISK` → excludes the failing primer pair, tightens minimum annealing length, and advances to the next ranked thermodynamic candidate.

## Full Experimental Design Reports & Protocol Integration

- **Full Experimental Design Report in Markdown Tab**: `export_cloning_protocol` generates a complete bench-ready Markdown report — including strategy summary, multi-strategy Pareto comparison (when `multiStrategyRanking: true`), incremental refinement delta table (when refining from `baseConstructId`), silent diagnostic screening site notes, primer tables with annealing cores highlighted, single-digest or inverse-PCR vector linearization steps, unified multi-part annealing temperature schedules, stoichiometry & thermocycling tables, 6-gate verification receipts (with Stage 3 Gate 6 reconciliation), and an embedded **diagnostic agarose gel SVG** — and opens it directly in a workspace **Markdown tab**. Workspace Chat can use an open Markdown report tab as its **Active Tab** (`read_document`, `view_markdown_file`, `write_markdown_file`) so you can inspect, annotate, or revise the report conversationally.
- **Autonomous Design Route (`design_auto`) & Campaign Modes**: Under the **Autonomous Design (`design_auto`)** confirmation preference (see [Confirmation Preferences](CONFIRMATION_PREFERENCES.md)), `run_experiment_design_workflow` executes end-to-end design, closed-loop optimization, live stage/iteration progress telemetry, and non-destructive deliverables without confirmation prompts — including:
  - **Multi-Strategy Pareto Ranking (`multiStrategyRanking: true`)**: Simulates and compares feasible cloning strategies (restriction, NEBuilder HiFi, In-Fusion, Golden Gate across all 5 Type IIS enzymes `BsaI`/`BsmBI`/`BbsI`/`SapI`/`PaqCI`) on composite wet-lab utility.
  - **Incremental Follow-Up Refinement (`baseConstructId`)** & **Idempotent Deliverable Resume (`resumeDeliverablesOnly: true`)**: Derive revised constructs with lineage and before/after delta tables, or complete pending Stage 4–8 deliverables without recalculating verified designs.
  - **Batch & Combinatorial Campaigns (`targets[]`)**: Share one destination vector/template across multiple targets and export a single deduplicated 96-well plate oligo CSV, combined multi-construct diagnostic gel SVG, and batch Markdown summary.
  - **Smart Multi-Site SDM (`mutations[]`, `multiSiteStrategy`)**: Auto-locates annotated plasmid CDS features, supports both Q5 back-to-back and QuikChange overlapping primers, merges proximal mutations (≤15 bp) into one composite primer pair, and supports one-pot multi-fragment seamless assembly for distant multi-site mutations.
- **Multi-CDS Operons, Flanked Genes & Non-Coding Inserts**: The verification engine handles multi-CDS operons, genes with upstream/downstream flanking regions, and non-coding inserts accurately without raising spurious reading-frame failures, and protects non-coding regulatory elements (promoters/RBS/terminators) from codon domestication.
- **Protocol Manager Integration**: Cloning design and protocol export automatically honor your active lab preset from the [Protocol Manager](PROTOCOL_MANAGER.md) (29 built-in commercial kits across 6 categories, plus custom lab protocols) or explicit protocol IDs referenced via `@` in Workspace Chat, propagating salt/Tm conditions, `primerStyle`, `clampBases`, `compatibleEnzymes`, overlap bounds, and `maxTmDiffC` directly into design and verification.

## Tool Reference

All cloning tools are available across ChatBox, MCP (`tools` mode), and the [Command-Line Interface](CLI.md):

| Tool | Purpose |
| --- | --- |
| `run_experiment_design_workflow` | Unified autonomous end-to-end route: plan → closed-loop design & optimization (cloning, multi-part, SDM, oligo annealing, PCR, diagnostic digest) → diagnostic gel optimization → tab, gel, primer, report, and optional additive project sync |
| `optimize_pcr_primers` | Closed-loop PCR/qPCR primer optimizer with full-template in-silico off-target & self-priming simulation, dimer/hairpin QC, iterative refinement, and persistent amplicon `constructId` |
| `optimize_diagnostic_digest` | Multi-enzyme (`1`–`2` cutters) and multi-percentage (`0.8%`–`2.0%`) agarose gel diagnostic digest optimizer comparing recombinant construct vs empty vector and inverted insert orientation |
| `plan_cloning_strategy` | Profile vector MCS, unique cutters, and rank cloning strategies |
| `design_and_verify_cloning` | Run the full closed-loop design → simulate → verify → refine workflow (single-insert, multi-part `parts[]`, SDM `mutationSpec`/`aaMutation`, or `oligo_annealing`) |
| `design_cloning_primers` | Design ranked 5′-tailed cloning primer pairs with dimer/hairpin filtering |
| `design_verification_primers` | Design PCR-simulated Colony PCR screening pairs and Sanger sequencing walk primers |
| `domesticate_sequence` | Remove unwanted restriction sites from a coding sequence via minimal synonymous mutations |
| `simulate_cloning` | Run an independent in-silico cloning operation and store the resulting `constructId` |
| `verify_cloning_construct` | Run the 6-gate verification engine on any construct or `constructId` |
| `export_cloning_protocol` | Export a bench-ready Markdown wet-lab protocol (stoichiometry, thermocycling, KLD/rSAP mitigations) and CSV oligo order sheet |
| `list_cloning_constructs` / `get_cloning_construct` | Inspect stored session constructs and export GenBank or FASTA |
| `open_construct_in_tab` | Display a verified construct in the browser, open Plasmid View, and register its primers into PrimerManager |
| `check_primer_dimer` | Standalone thermodynamic QC for primer self-dimers, hetero-dimers, and hairpins |

## Example ChatBox Prompts

- *"Clone `lacZ` into the currently loaded plasmid vector using the best strategy, verify the reading frame, show a diagnostic gel comparing construct vs empty vector, and export the wet-lab protocol."*
- *"Assemble these 3 DNA parts into our destination plasmid via BsaI Golden Gate, domesticating any internal BsaI sites automatically."*
- *"Design Q5 site-directed mutagenesis primers to introduce the `K42A` substitution in `targetGene`, verify the mutant plasmid in silico, and give me the KLD protocol."*
- *"Clone this 20-nt CRISPR sgRNA spacer into our BbsI plasmid vector with a 5′-G for the U6 promoter and output the top/bottom oligo order sheet."*
