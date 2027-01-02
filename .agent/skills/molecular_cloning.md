---
name: molecular_cloning
version: 1.0.0
description: |
  Autonomously design a molecular cloning experiment (restriction, NEBuilder/Gibson, Golden Gate,
  or site-directed mutagenesis), validate accuracy through independent in-silico PCR and assembly
  simulation across 6 verification gates, automatically refine the design from simulation feedback,
  and visualize the verified recombinant construct and diagnostic gel.

category: cloning
tags:
  - cloning
  - molecular_cloning
  - gibson
  - nebuilder
  - golden_gate
  - restriction
  - mutagenesis
  - verification

triggers:
  - 'clone [gene] into [vector]'
  - 'design a molecular cloning experiment for [gene]'
  - 'insert [gene] into plasmid'
  - 'build recombinant plasmid with [gene]'
  - 'Gibson / Golden Gate / restriction cloning for [gene]'

preconditions:
  - condition: genome_loaded
    description: A vector plasmid and/or target gene record should be loaded in CodeXomics, or passed directly by project filePath in SequenceRefs (no tab pre-load required for filePath refs)
    check_tool: get_current_state
    required: false

inputs:
  insert_gene_or_sequence:
    type: string
    description: Target gene name (from loaded annotations) or DNA sequence to clone
    required: true
  vector_record:
    type: string
    description: Optional vector chromosome/record name or constructId (omit to use active record)
    default: ''
  method:
    type: string
    description: Cloning method (auto, restriction_insertion, nebuilder, gibson, golden_gate, in_fusion, gateway_bp, gateway_lr, mutagenesis, oligo_annealing)
    default: auto
  parts:
    type: array
    description: Optional ordered list of DNA parts (1+ parts; 2+ for multi-part Golden Gate, In-Fusion, or NEBuilder/Gibson assembly)
    default: []
  mutation_spec:
    type: object
    description: "Optional site-directed mutagenesis spec (e.g. { aaMutation: 'K42A', cdsStart, cdsEnd } or { position, length, replacement })"
    default: null
  goal:
    type: string
    description: Biological goal (expression, fusion_n_term, fusion_c_term, knockout)
    default: expression
  expected_protein:
    type: string
    description: Optional expected amino acid sequence for strict in-frame translation verification
    default: ''
  open_construct:
    type: boolean
    description: Load the verified construct into a new browser record / Plasmid View
    default: true

steps:
  - id: check_state
    description: 'Inspect loaded records/chromosomes so vector and insert references are exact'
    tool: get_current_state
    on_error: abort
    store_result_as: state

  - id: plan_strategy
    description: 'Profile the vector (unique cutters, MCS, essential markers) and rank cloning methods'
    tool: plan_cloning_strategy
    parameters:
      insertGeneName: '{{input.insert_gene_or_sequence}}'
      goal: '{{input.goal}}'
    depends_on: [check_state]
    on_error: skip
    store_result_as: plan

  - id: design_and_verify
    description: >-
      Run the closed-loop design, independent in-silico PCR + assembly simulation, 6-gate
      verification, and automatic feedback refinement loop.
    tool: design_and_verify_cloning
    parameters:
      insertGeneName: '{{input.insert_gene_or_sequence}}'
      method: '{{input.method}}'
      goal: '{{input.goal}}'
      expectedProtein: '{{input.expected_protein}}'
      allowDomestication: true
      allowStrategyFallback: true
    depends_on: [check_state]
    on_error: abort
    store_result_as: cloning_result

  - id: simulate_diagnostic_gel
    description: 'Render a multi-lane diagnostic agarose gel comparing the empty vector and recombinant construct'
    tool: simulate_gel_electrophoresis
    parameters:
      gelPercentage: '{{steps.cloning_result.verification.recommendedDiagnosticDigest.gelPercentage}}'
      lanes:
        - label: 'Construct Digest'
          fragments: '{{steps.cloning_result.verification.recommendedDiagnosticDigest.constructBandsBp}}'
          topology: 'linear'
        - label: 'Empty Vector Digest'
          fragments: '{{steps.cloning_result.verification.recommendedDiagnosticDigest.emptyVectorBandsBp}}'
          topology: 'linear'
    depends_on: [design_and_verify]
    on_error: skip

  - id: open_construct
    description: 'Open source genome/plasmid tabs and display the verified recombinant construct in a dedicated Plasmid View tab'
    tool: open_construct_in_tab
    condition: '{{input.open_construct}} == true'
    parameters:
      constructId: '{{steps.cloning_result.constructId}}'
      openPlasmidView: true
      newTab: true
      openSourceFiles: true
    depends_on: [simulate_diagnostic_gel]
    on_error: skip

  - id: generate_report
    description: 'Generate the complete experimental design report (with design details, 6-gate verification, oligo order sheet, bench protocol, and embedded diagnostic gel SVG) and open it in a new workspace Markdown reader tab'
    tool: export_cloning_protocol
    parameters:
      constructId: '{{steps.cloning_result.constructId}}'
      format: 'all'
      includeGelFigure: true
      openInTab: true
    depends_on: [open_construct]
    on_error: skip

parallel_groups: []

outputs:
  summary_template: |
    ## 🧪 Verified Molecular Cloning Design

    - **Construct ID:** `{{steps.cloning_result.constructId}}` (`{{steps.cloning_result.constructLength}} bp`, {{steps.cloning_result.constructTopology}})
    - **Method:** `{{steps.cloning_result.method}}` (Initial: `{{steps.cloning_result.initialMethod}}`, Iterations: {{steps.cloning_result.totalIterations}})
    - **Verification Status:** `{{steps.cloning_result.status}}` (Pass: {{steps.cloning_result.verification.passCount}}, Warn: {{steps.cloning_result.verification.warnCount}}, Fail: {{steps.cloning_result.verification.failCount}})

    ### Primers to Order (5′ → 3′)
    | Primer | Sequence | 5′ Tail | Annealing Tm | GC |
    | --- | --- | --- | --- | --- |
    | Forward | `{{steps.cloning_result.primers.forward.sequence}}` | `{{steps.cloning_result.primers.forward.fivePrimeTail}}` | {{steps.cloning_result.primers.forward.tm}}°C | {{steps.cloning_result.primers.forward.gcContent}}% |
    | Reverse | `{{steps.cloning_result.primers.reverse.sequence}}` | `{{steps.cloning_result.primers.reverse.fivePrimeTail}}` | {{steps.cloning_result.primers.reverse.tm}}°C | {{steps.cloning_result.primers.reverse.gcContent}}% |

    ### Verification Primers
    Report the automatically designed **Colony PCR** screening pairs (directional junction and flanking, with simulated positive vs empty-vector band sizes) and **Sanger sequencing** walk primers from `cloning_result.verificationPrimers` (or call `design_verification_primers` for existing constructs).

    Report every refinement action in `iterations`, any domestication mutations, and the recommended
    diagnostic restriction digest bands.

  actions_on_success:
    - navigate_to_result: true

expected_duration:
  min_seconds: 5
  max_seconds: 30
  note: 'Runs entirely locally using deterministic thermodynamics, in-silico simulation, and 6-gate verification.'

agent_notes: |
  - Never hand-edit or concatenate DNA sequences in prose. Always use `run_experiment_design_workflow`
    (for a single-call end-to-end autonomous design, optimization, diagnostic digest, gel, tab, and report
    pipeline) or `design_and_verify_cloning` (plus `optimize_diagnostic_digest`, `open_construct_in_tab`,
    and `export_cloning_protocol`) so sequence algebra, reading frames, primer dimers, and off-target
    amplicons are computed and verified deterministically.
  - When vector and insert live in two separate project files (e.g. a bacterial genome .gbk and a
    plasmid .gb), discover project file paths using `manage_project(action="list_files")` rather than
    `find_files` with an empty query. Pass both files directly to plan_cloning_strategy / design_and_verify_cloning via
    SequenceRefs (`vector: { filePath: "/path/to/PBR322.gb" }`, `insert: { filePath: "/path/to/ECOLI.gbk",
    geneName: "lysC" }`) for fast in-silico computation WITHOUT loading multi-MB genomes into tabs first,
    and then call `open_construct_in_tab` with `openSourceFiles: true, newTab: true, openPlasmidView: true`
    so the source genome, source plasmid, and newly built recombinant plasmid are all opened in dedicated
    workspace tabs.
  - For a contiguous multi-gene cluster or operon from a genome file (e.g. E. coli `thrA`, `thrB`, `thrC`),
    pass `insert: { filePath: "/path/to/ECOLI.gbk", geneNames: ["thrA", "thrB", "thrC"] }` (with optional
    `upstreamBp` / `downstreamBp` to include a native promoter/terminator) or explicit `{ filePath, start, end }`
    directly to `plan_cloning_strategy` and `design_and_verify_cloning`. All enclosed CDS annotations are
    preserved and verified independently in Gate 1. Only use `parts[]` when assembling non-contiguous fragments.
  - design_and_verify_cloning ALREADY performs complete 6-gate verification; do not call
    verify_cloning_construct redundantly afterward unless you modify the construct.
  - Session constructIds (cst_*) are ephemeral to the current run. Always use the exact constructId
    returned by design_and_verify_cloning in the current turn — NEVER reuse a constructId recalled
    from Knowledge Base or an earlier session.
  - Prefer passing constructId, filePath, or chromosome/geneName references rather than raw multi-kb DNA strings.
  - Inspect cloning_result.iterations and cloning_result.verification.diagnostics: explain any
    automatic repairs performed (such as enzyme switching, synonymous domestication, frame padding,
    homology arm adjustment, or strategy escalation to NEBuilder HiFi).
  - For multi-part cloning (2+ non-contiguous fragments of arbitrary count), pass `parts` to `run_experiment_design_workflow`, `design_and_verify_cloning`, or `plan_cloning_strategy` (with `method: 'golden_gate'`, `'nebuilder'`, `'gibson'`, or `'in_fusion'`; internal Type IIS sites are domesticated and junction overlap splits are rebalanced automatically). When the user requests end-to-end design, verification, tab opening, and full report export, prefer a single `run_experiment_design_workflow` call over manually chaining 4–5 separate tools.
  - For site-directed mutagenesis (point mutations, codon substitutions like `K42A`, insertions, or deletions), pass `method: 'mutagenesis'` and `mutationSpec` (or `aaMutation`) to `design_and_verify_cloning`.
  - For CRISPR sgRNA / shRNA / short linker oligo duplex cloning into BbsI/BsmBI/dual-enzyme vectors, pass `method: 'oligo_annealing'`, `spacerSequence`, and optionally `prependGForU6: true`.
  - Call `export_cloning_protocol` with the returned `constructId` (`format: 'all', includeGelFigure: true, openInTab: true`) to persist and open the complete experimental design report (with embedded diagnostic gel SVG and CSV oligo ordering sheet) in a new workspace Markdown reader tab.
  - Strategy and protocol selection supports two general-purpose modes:
    1. **User-specified via `@` protocol reference or named kit**: When the user attaches `@` protocol references (or names a commercial enzyme/kit such as NEB Golden Gate BsaI/BsmBI, NEB Gibson, Takara In-Fusion, Vazyme ClonExpress II/Ultra, Phanta Max, PrimeSTAR Max, Thermo FastDigest, NEB rCutSmart, Q5 SDM, etc.), honor those protocols for this turn only (never mutate the user's persisted active lab preset). Pass their IDs via `protocolIds` (turn `@` references are also bound automatically to `plan_cloning_strategy`, `design_and_verify_cloning`, and `export_cloning_protocol`). With `method: 'auto'`, `plan_cloning_strategy` and `design_and_verify_cloning` automatically adopt the pinned protocol's cloning method, Type IIS enzyme, and overlap/primer constraints. If `plan_cloning_strategy` reports `pinnedProtocol.feasible === false`, explain clearly why the pinned protocol is incompatible with this vector/insert (and only escalate if fallback is appropriate, or set `allowStrategyFallback: false` when the user strictly requires that protocol).
    2. **AI-decided (no `@` protocol or method specified)**: Inspect ALL candidates returned by `plan_cloning_strategy` (directional restriction cloning, seamless assembly — NEBuilder/Gibson/In-Fusion, Golden Gate, Gateway, etc.) rather than assuming a single fixed method. You may either pass `method: 'auto'` to use the top-ranked feasible strategy or explicitly choose the best `method` (e.g. `restriction_insertion`, `golden_gate`, `gibson`, `in_fusion`, `nebuilder`, `gateway_bp`, `gateway_lr`, `mutagenesis`, `oligo_annealing`) together with matching kit(s) via `list_protocols` / `protocolIds` based on biological goals, fragment count, scarless needs, and vector features. Use `calculate_protocol_mix` for scaled N-reaction Master Mix pipetting tables.
  - Use `design_verification_primers` when the user asks specifically for colony PCR or Sanger sequencing primers for an existing recombinant construct.
  - Duplicate primer-name detection is built into all cloning and verification primer workflows (`design_cloning_primers`, `design_and_verify_cloning`, `design_verification_primers`, `simulate_cloning`, and `open_construct_in_tab`). Existing saved primers with different sequences are preserved and conflicting generated names are disambiguated automatically; report any `renamedFrom` / `existingLibraryMatch` names clearly in the summary.
  - If design_and_verify_cloning reports strategyEscalated=true or remaining warnings (such as
    NON_DIRECTIONAL_RISK or VECTOR_SELF_LIGATION_RISK), clearly communicate the wet-lab mitigation
    (e.g. rSAP/CIP phosphatase treatment or colony PCR orientation screening).
---

## Overview

End-to-end autonomous molecular cloning workflow:

1. Profiles the vector and insert (`plan_cloning_strategy`).
2. Runs the closed-loop design, independent in-silico PCR + assembly simulation, 6-gate verification, and automatic refinement engine (`design_and_verify_cloning`).
3. Opens the verified recombinant construct in Plasmid View (`open_construct_in_tab`) and renders a multi-lane diagnostic agarose gel comparing the empty vector against the recombinant construct (`simulate_gel_electrophoresis`).
