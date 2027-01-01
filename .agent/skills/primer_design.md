---
name: primer_design
version: 3.0.0
description: |
  End-to-end PCR primer design and experimental workflow: design protocol-aware PCR primers for a
  gene, gene cluster, or genomic region (honoring user `@`-referenced polymerase/screening protocols
  or AI-selected kits), run independent in-silico PCR simulation and 4-gate verification, save
  primers to the Primers track, open the designed PCR amplicon fragment in its own tab, and generate
  and open the complete PCR experimental design report (with gel SVG, oligo CSV, and wet-lab mix).

category: primer_design
tags:
  - primers
  - pcr
  - amplification
  - cloning
  - qpcr
  - verification
  - report

triggers:
  - 'design primers for [gene]'
  - 'create PCR primers to amplify [region]'
  - 'I need primers for [gene]'
  - 'design qPCR primers for [region]'
  - 'primers covering [gene] with [N] bp upstream'
  - 'design a PCR experiment for [gene]'
  - '设计 [gene] 的 PCR 引物'

preconditions:
  - condition: genome_loaded
    description: A genome or sequence file should be loaded in CodeXomics, or passed directly via project filePath
    check_tool: get_current_state
    required: false

# ─── Skill Inputs ─────────────────────────────────────────────────────────────
inputs:
  gene_or_region:
    type: string
    description: Gene name or locus_tag. For coordinates, pass chromosome/start/end instead.
    required: true
  upstream_bp:
    type: number
    description: Bases upstream of the gene start that the amplicon must include (default 0)
    default: 0
  downstream_bp:
    type: number
    description: Bases downstream of the gene end that the amplicon must include (default 0)
    default: 0
  target_tm:
    type: number
    description: Optional target melting temperature in °C (omit to use the selected PCR polymerase protocol default, typically 60°C)
    default: 60
  min_product_size:
    type: number
    description: Minimum amplicon size in bp (default 100)
    default: 100
  max_product_size:
    type: number
    description: Optional maximum amplicon size in bp (omit for full-gene amplification; set explicitly for qPCR or short internal amplicons)
    default: 0
  assay_type:
    type: string
    description: Assay goal (pcr, qpcr, colony_pcr, amplification)
    default: pcr
  check_specificity:
    type: boolean
    description: Scan the template chromosome for off-target binding sites (default true)
    default: true
  save_to_track:
    type: boolean
    description: Save the designed primer pair to the source genome Primers track (default true)
    default: true
  open_amplicon:
    type: boolean
    description: Open the simulated linear PCR amplicon fragment in its own genome tab (default true)
    default: true
  generate_report:
    type: boolean
    description: Generate and open the complete PCR experimental design report with gel SVG and oligo CSV (default true)
    default: true

# ─── Workflow Steps ────────────────────────────────────────────────────────────
steps:
  - id: check_state
    description: 'Inspect loaded records/chromosomes (or locate project sequence file via manage_project if no genome is loaded)'
    tool: get_current_state
    on_error: skip
    store_result_as: state

  - id: design_pair
    description: >-
      Design the protocol-aware PCR primer pair. Honors user `@`-referenced PCR polymerase protocols
      automatically (or AI-selected protocolIds) for salt conditions, annealing length, and target Tm.
      Do not chain find_gene_by_name -> get_sequence -> design_primers.
    tool: design_primers
    parameters:
      geneName: '{{input.gene_or_region}}'
      upstreamBp: '{{input.upstream_bp}}'
      downstreamBp: '{{input.downstream_bp}}'
      minProductSize: '{{input.min_product_size}}'
    depends_on: [check_state]
    on_error: abort
    store_result_as: pair

  - id: simulate_pcr
    description: >-
      Independently simulate PCR amplification with the designed primers to produce a persistent
      linear PCR amplicon constructId with preserved CDS/feature annotations, 4-gate PCR verification
      (amplicon integrity, off-target/self-priming specificity, primer thermodynamics/dimers, gel
      resolvability), and bound wet-lab PCR protocol metadata.
    tool: simulate_cloning
    parameters:
      operation: 'pcr'
      name: '{{input.gene_or_region}}_PCR_amplicon'
      forward: '{{steps.pair.forward.sequence}}'
      reverse: '{{steps.pair.reverse.sequence}}'
      forwardName: '{{input.gene_or_region}}_F'
      reverseName: '{{input.gene_or_region}}_R'
      assayType: '{{input.assay_type}}'
    depends_on: [design_pair]
    on_error: abort
    store_result_as: pcr_result

  - id: specificity_forward
    description: >-
      Scan the loaded chromosome or project filePath for forward-primer binding sites (pass
      chromosome — plus filePath when working from an unloaded project file — without
      templateSequence or start/end to scan the full chromosome).
    tool: find_primer_binding_sites
    condition: '{{input.check_specificity}} == true'
    parameters:
      sequence: '{{steps.pair.forward.sequence}}'
      chromosome: '{{steps.pair.target.chromosome}}'
      filePath: '{{steps.pair.target.filePath}}'
      scoringMode: 'thermodynamic'
      maxMismatches: 3
      max3PrimeMismatches: 1
    depends_on: [design_pair]
    on_error: skip
    store_result_as: fwd_sites

  - id: specificity_reverse
    description: 'Scan the loaded chromosome or project filePath for reverse-primer binding sites'
    tool: find_primer_binding_sites
    condition: '{{input.check_specificity}} == true'
    parameters:
      sequence: '{{steps.pair.reverse.sequence}}'
      chromosome: '{{steps.pair.target.chromosome}}'
      filePath: '{{steps.pair.target.filePath}}'
      scoringMode: 'thermodynamic'
      maxMismatches: 3
      max3PrimeMismatches: 1
    depends_on: [design_pair]
    on_error: skip
    store_result_as: rev_sites

  - id: save_forward
    description: 'Save the forward primer to the source genome Primers track at its genomic binding site'
    tool: save_primer
    condition: '{{input.save_to_track}} == true'
    parameters:
      name: '{{input.gene_or_region}}_F'
      chromosome: '{{steps.pair.target.chromosome}}'
      start: '{{steps.pair.forward.genomicStart}}'
      end: '{{steps.pair.forward.genomicEnd}}'
      strand: '{{steps.pair.forward.strand}}'
      sequence: '{{steps.pair.forward.sequence}}'
      description: 'Tm {{steps.pair.forward.tm}}°C, GC {{steps.pair.forward.gcContent}}%'
    depends_on: [design_pair]
    on_error: skip

  - id: save_reverse
    description: 'Save the reverse primer to the source genome Primers track'
    tool: save_primer
    condition: '{{input.save_to_track}} == true'
    parameters:
      name: '{{input.gene_or_region}}_R'
      chromosome: '{{steps.pair.target.chromosome}}'
      start: '{{steps.pair.reverse.genomicStart}}'
      end: '{{steps.pair.reverse.genomicEnd}}'
      strand: '{{steps.pair.reverse.strand}}'
      sequence: '{{steps.pair.reverse.sequence}}'
      description: 'Tm {{steps.pair.reverse.tm}}°C, GC {{steps.pair.reverse.gcContent}}%'
    depends_on: [design_pair]
    on_error: skip

  - id: simulate_diagnostic_gel
    description: 'Visualize the expected PCR amplicon band alongside an appropriate DNA ladder'
    tool: simulate_gel_electrophoresis
    parameters:
      fragments:
        - '{{steps.pcr_result.length}}'
      laneLabel: '{{input.gene_or_region}} PCR ({{steps.pcr_result.length}} bp)'
      topology: 'linear'
      gelPercentage: '{{steps.pcr_result.recommendedGelPercentage}}'
      ladderType: '{{steps.pcr_result.recommendedLadder}}'
      showLadder: true
    depends_on: [simulate_pcr]
    on_error: skip

  - id: open_pcr_fragment
    description: 'Open the designed linear PCR amplicon fragment in its own genome tab (with Primers track annotated) and companion source file if applicable'
    tool: open_construct_in_tab
    condition: '{{input.open_amplicon}} == true'
    parameters:
      constructId: '{{steps.pcr_result.constructId}}'
      openPlasmidView: false
      newTab: true
      openSourceFiles: true
    depends_on: [simulate_pcr]
    on_error: skip

  - id: generate_report
    description: >-
      Generate the complete PCR Experimental Design Report (Markdown with full provenance, 4-gate
      PCR verification table, primer thermodynamics, embedded agarose gel SVG figure, wet-lab PCR
      master mix & thermocycler protocol, and CSV oligo order sheet), persist to reports/, and open
      in a new workspace Markdown reader tab.
    tool: export_cloning_protocol
    condition: '{{input.generate_report}} == true'
    parameters:
      constructId: '{{steps.pcr_result.constructId}}'
      format: 'all'
      includeGelFigure: true
      openInTab: true
    depends_on: [open_pcr_fragment]
    on_error: skip

parallel_groups:
  - group_id: specificity_checks
    steps: [specificity_forward, specificity_reverse]
  - group_id: primer_track_writes
    steps: [save_forward, save_reverse]

outputs:
  summary_template: |
    ## 🧫 Verified PCR Primer & Experimental Design: {{input.gene_or_region}}

    - **Amplicon ID:** `{{steps.pcr_result.constructId}}` (`{{steps.pcr_result.length}} bp`, linear)
    - **Verification Status:** `{{steps.pcr_result.verification.status}}` (Pass: {{steps.pcr_result.verification.passCount}}, Warn: {{steps.pcr_result.verification.warnCount}}, Fail: {{steps.pcr_result.verification.failCount}})
    - **PCR Protocol:** {{steps.pcr_result.protocolUsed.name}} (Recommended Ta: {{steps.pcr_result.recommendedTaC}} °C)

    | | Forward | Reverse |
    |---|---|---|
    | Sequence (5'→3') | `{{steps.pair.forward.sequence}}` | `{{steps.pair.reverse.sequence}}` |
    | Length | {{steps.pair.forward.length}} nt | {{steps.pair.reverse.length}} nt |
    | Tm | {{steps.pair.forward.tm}}°C | {{steps.pair.reverse.tm}}°C |
    | GC | {{steps.pair.forward.gcContent}}% | {{steps.pair.reverse.gcContent}}% |
    | Position | {{steps.pair.forward.genomicStart}}–{{steps.pair.forward.genomicEnd}} ({{steps.pair.forward.strand}}) | {{steps.pair.reverse.genomicStart}}–{{steps.pair.reverse.genomicEnd}} ({{steps.pair.reverse.strand}}) |
    | Genome binding sites | {{steps.fwd_sites.sites.length}} | {{steps.rev_sites.sites.length}} |

    **Amplicon:** {{steps.pcr_result.length}} bp · **ΔTm:** {{steps.pair.tmDifference}}°C · **Gel:** {{steps.pcr_result.recommendedGelPercentage}}% agarose ({{steps.pcr_result.recommendedLadder}} ladder)

    Report every entry in `{{steps.pair.warnings}}` and `{{steps.pcr_result.verification.diagnostics}}` verbatim, confirm the opened PCR amplicon tab, and provide the generated Markdown report & oligo CSV paths.

  actions_on_success:
    - navigate_to_result: true

expected_duration:
  min_seconds: 5
  max_seconds: 30
  note: 'Runs locally with deterministic primer thermodynamics, in-silico PCR simulation, tab opening, and report export. Optional BLAST adds 30–60s.'

agent_notes: |
  - Protocol selection supports two general-purpose modes:
    1. **User-specified via `@` protocol reference or named polymerase/kit**: When the user attaches
       `@` protocol references (e.g. `@Vazyme 2x Phanta Max Master Mix`, `@NEB Q5 High-Fidelity 2X Master Mix`,
       `@Takara PrimeSTAR Max`, `@Thermo DreamTaq Green`, `@E. coli Colony PCR 2X Taq`, `@Sanger Sequencing Prep`),
       honor those protocols for this turn only (never mutate the user's persisted active lab preset).
       Turn `@` references are automatically applied to `design_primers`, `simulate_cloning`, and
       `export_cloning_protocol` and may also be passed explicitly via `protocolIds`.
    2. **AI-decided (no `@` protocol specified)**: Choose the most suitable PCR polymerase/protocol
       based on the user's experiment goal — e.g. high-fidelity cloning/full-gene PCR (`neb_q5_2x_master_mix`,
       `vazyme_phanta_max_p525`, `takara_primestar_max`), fast routine/colony screening (`thermo_dreamtaq_green`,
       `neb_onetaq_2x_master_mix`, `ecoli_colony_pcr_2x_taq`), or long/high-GC templates — via `list_protocols`
       and `protocolIds`, or rely on the active lab preset.
  - Call `design_primers` ONCE with `geneName` (or `filePath` + `geneName` / `geneNames` when working
    directly from a project genome file discovered via `manage_project(action="list_files")`), or call
    `optimize_pcr_primers` / `run_experiment_design_workflow(experimentType='pcr')` for closed-loop
    full-template off-target, self-priming, dimer/hairpin, and Tm optimization with automatic amplicon
    artifact persistence. Do NOT chain `find_gene_by_name` -> `get_sequence` -> `design_primers`.
  - Always omit `maxProductSize` when amplifying a full gene or gene cluster (it defaults to the full
    target length). Set `maxProductSize` only for short internal amplicons or qPCR (e.g. 80–200 bp).
  - Always run `simulate_cloning(operation='pcr', ...)` with the designed forward and reverse primers
    against the same template (`chromosome` or `templateFilePath` / `template: { filePath }`) to
    independently verify amplicon length, off-target/self-priming specificity, primer thermodynamics,
    and to obtain a persistent `constructId` for the linear PCR fragment.
  - Never hand-concatenate DNA sequences in prose or skip `open_construct_in_tab` /
    `export_cloning_protocol` when the user asks for an end-to-end PCR experiment design:
    1. Call `open_construct_in_tab(constructId, openPlasmidView=false, newTab=true, openSourceFiles=true)`
       so the designed PCR amplicon fragment opens in its own tab with its primers annotated.
    2. Call `export_cloning_protocol(constructId, format='all', includeGelFigure=true, openInTab=true)`
       so the complete PCR experimental design report (with gel SVG, oligo ordering CSV, and wet-lab
       PCR mix + thermocycler schedule) is saved to `reports/` and opened in a new Markdown reader tab.
  - Note: session `constructId`s (`cst_*`) are ephemeral to the current run — always use the exact
    `constructId` returned by `simulate_cloning` in the current turn.
  - upstream/downstream are biological, not coordinate-based: on a reverse-strand gene, upstream
    means HIGHER genomic coordinates. `design_primers` already handles this; do not flip it.
  - When `save_primer` is called on a loaded source genome, pass `target.chromosome`, `genomicStart`,
    `genomicEnd`, `strand`, and `sequence` from `design_primers`. Prefer `suggestedName` from
    `design_primers` when provided; duplicate-name detection is built into both `design_primers`
    and `save_primer` (preserving existing primers with different sequences and auto-disambiguating
    conflicting names unless `onNameConflict='error'` is requested). If `save_primer` reports
    `renamedFrom` or `reusedExisting: true`, report the actual `savedName` in the final summary.
  - Only reach for `blast_search` when cross-organism specificity outside the loaded genome is
    explicitly requested (`blastType='blastn'`, `database='nt'`, `maxTargets`).
---

## Overview

End-to-end autonomous PCR primer design and experimental reporting workflow supporting both
**AI-decided** polymerase/protocol selection and **user `@`-referenced protocols**:

1. Inspects the loaded genome or project sequence file (`get_current_state` / `manage_project`).
2. Designs protocol-aware primers (`design_primers`) honoring `@`-referenced or AI-selected PCR polymerase constraints.
3. Independently simulates PCR amplification and runs 4-gate verification (`simulate_cloning(operation='pcr')`) to create a verified linear amplicon `constructId`.
4. Scans genome-wide specificity (`find_primer_binding_sites`), pins primers to the source Primers track (`save_primer`), and renders a simulated gel (`simulate_gel_electrophoresis`).
5. Opens the designed linear PCR amplicon fragment in its own genome tab (`open_construct_in_tab`).
6. Generates and opens the complete PCR Experimental Design Report with embedded gel SVG, CSV oligo sheet, and wet-lab bench mix (`export_cloning_protocol`).

## Workflow

| #   | Step                           | Purpose                                                               |
| --- | ------------------------------ | --------------------------------------------------------------------- |
| 1   | `get_current_state`            | Confirm loaded genome/contigs (or locate project file via `manage_project`) |
| 2   | `design_primers`               | Design protocol-aware F/R primer pair with genomic coordinate mapping |
| 3   | `simulate_cloning(pcr)`        | Independent in-silico PCR simulation, 4-gate QC, persistent `constructId` |
| 4   | `find_primer_binding_sites` ×2 | Full-chromosome thermodynamic off-target scan (parallel)              |
| 5   | `save_primer` ×2               | Save both primers to the source genome Primers track (parallel)       |
| 6   | `simulate_gel_electrophoresis` | Visualize expected PCR amplicon band vs DNA ladder                    |
| 7   | `open_construct_in_tab`        | Open the verified linear PCR fragment in its own dedicated tab        |
| 8   | `export_cloning_protocol`      | Persist & open full PCR design report (Markdown + gel SVG + oligo CSV) |

## Interpreting Results & Troubleshooting

| Signal / Problem                     | Reading / Action                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------- |
| `tmDifference` > 3 °C                | Unequal annealing; tighten Tm tolerance or adjust primer lengths                |
| `PCR_OFF_TARGET_AMPLICON`            | Extra predicted PCR products; shift binding window or raise annealing temp      |
| `PRIMER_HETERO_DIMER` (3′-end)       | Extendable primer-dimer risk; redesign one primer shifted by 2–5 nt             |
| `design_primers` returns `{ error }` | Constraints too tight; widen `maxProductSize` or relax `targetTm`               |
| Gene not found                       | Verify exact `locus_tag` or pass `chromosome`/`start`/`end` or project `filePath` |
