---
name: autonomous_experiment_design
version: 1.0.0
description: |
  End-to-end autonomous experiment design, closed-loop optimization, in-silico verification,
  and execution workflow covering molecular cloning (single-insert, multi-part, mutagenesis,
  CRISPR oligo annealing), closed-loop PCR/qPCR primer optimization, and multi-enzyme diagnostic
  restriction digest optimization. Runs review-free under the Autonomous Design permission mode
  while keeping destructive file/genome edits and manual review sign-offs gated.

category: cloning
tags:
  - experiment_design
  - autonomous
  - closed_loop
  - cloning
  - pcr
  - optimization
  - diagnostic_digest
  - workflow

triggers:
  - 'run autonomous experiment design workflow'
  - 'autonomously design, optimize, and execute [experiment]'
  - 'optimize PCR primers and run full report'
  - 'optimize diagnostic restriction digest'
  - '免审自主实验设计'
  - '自主设计并优化实验工作流'

preconditions:
  - condition: genome_loaded
    description: A genome/plasmid record is loaded in CodeXomics, or project filePaths / constructIds are supplied directly
    check_tool: get_current_state
    required: false

inputs:
  experiment_type:
    type: string
    description: Workflow type (auto, cloning, multi_part_cloning, mutagenesis, oligo_annealing, pcr, diagnostic_digest)
    default: auto
  vector_or_template:
    type: string
    description: Vector plasmid filePath/chromosome/constructId (cloning/mutagenesis/oligo) or target filePath/chromosome (pcr)
    default: ''
  target_gene_or_insert:
    type: string
    description: Target gene name, operon geneNames, or DNA sequence
    default: ''
  method:
    type: string
    description: Cloning/design method (auto, restriction_insertion, nebuilder, gibson, golden_gate, in_fusion, gateway_bp, gateway_lr, mutagenesis, oligo_annealing, pcr)
    default: auto
  record_to_project:
    type: boolean
    description: Optionally sync additive primers, construct, and an unreviewed experiment record to Project Manager
    default: false

steps:
  - id: discover_inputs
    description: 'Inspect loaded records or locate project files via manage_project(list_files) when file paths are not yet known'
    tool: get_current_state
    on_error: skip
    store_result_as: state

  - id: run_autonomous_workflow
    description: >-
      Execute the unified autonomous plan -> design -> independent simulation -> verification ->
      closed-loop optimization -> diagnostic digest optimization -> deliverable execution route
      (multi-lane gel, construct/amplicon tab, primer saving, Markdown design report + gel SVG +
      oligo CSV).
    tool: run_experiment_design_workflow
    parameters:
      experimentType: '{{input.experiment_type}}'
      method: '{{input.method}}'
      optimizeDiagnosticDigest: true
      executeGel: true
      executeOpenTab: true
      executeSavePrimers: true
      executeExportReport: true
      recordToProject: '{{input.record_to_project}}'
    depends_on: [discover_inputs]
    on_error: abort
    store_result_as: workflow_result

parallel_groups: []

outputs:
  summary_template: |
    ## 🧪 Autonomous Experiment Design Workflow Receipt

    - **Workflow ID:** `{{steps.workflow_result.workflowId}}` (`{{steps.workflow_result.experimentType}}`)
    - **Execution Route:** `{{steps.workflow_result.executionRoute}}` · **Evidence Boundary:** `{{steps.workflow_result.evidenceBoundary}}`
    - **Construct / Amplicon:** `{{steps.workflow_result.constructId}}` (`{{steps.workflow_result.constructLength}} bp`, {{steps.workflow_result.constructTopology}})
    - **Verification Status:** `{{steps.workflow_result.status}}`
    - **Optimization:** {{steps.workflow_result.optimization.totalIterations}} iteration(s) (repaired: {{steps.workflow_result.optimization.repaired}})

    Summarize all executed stages (`stages`), primers/oligos, diagnostic digest & gel bands,
    opened tabs, exported report/CSV paths, and any remaining verification warnings or wet-lab mitigations.

  actions_on_success:
    - navigate_to_result: true

expected_duration:
  min_seconds: 5
  max_seconds: 30
  note: 'Runs locally with deterministic in-silico simulation, closed-loop optimization, and workspace deliverable generation.'

agent_notes: |
  - Prefer `run_experiment_design_workflow` when the user wants an end-to-end autonomous design,
    optimization, verification, and execution route in one cohesive pipeline instead of manually
    chaining 6-8 separate calls.
  - Set `multiStrategyRanking: true` when the user asks to compare or pick the best strategy across
    restriction cloning, NEBuilder/Gibson seamless assembly, and Golden Gate.
  - For iterative follow-up adjustments on a recently designed construct (e.g., changing Tm, method,
    or protocol), pass `baseConstructId` to derive a new version with `deltaFromBase` comparison.
  - For partial delivery recovery (e.g., report export or tab opening failed after verification passed),
    pass `constructId` with `resumeDeliverablesOnly: true` instead of rerunning design from scratch.
  - For multi-gene cloning or batch primer campaigns sharing one vector/template, pass `targets: [...]`
    to run a batch autonomous workflow and obtain one deduplicated 96-well oligo order CSV.
  - Under the **Autonomous Design (`design_auto`)** permission preference, all non-destructive design,
    optimization, simulation, gel visualization, construct tab, report export, and additive project
    recording tools execute without confirmation popups, while destructive file/genome edits and
    manual review sign-off (`submit_experiment_review`) remain gated.
  - For standalone closed-loop PCR/qPCR primer optimization (without opening tabs or exporting reports),
    call `optimize_pcr_primers`.
  - For standalone diagnostic restriction digest & agarose gel optimization (comparing recombinant vs
    empty vector and inverted orientation), call `optimize_diagnostic_digest`.
  - Honor any user `@`-referenced protocols automatically for this turn without mutating persisted presets.
  - Never represent in-silico verification (`evidenceBoundary: 'in_silico_computation'`) as physical
    wet-lab confirmation, and never invoke `submit_experiment_review` without explicit user intent.
---

## Overview

Unified review-free autonomous route for CodeXomics experiment design workflows:

1. **Plan & Protocol Resolution**: Infers workflow type (`cloning`, `multi_part_cloning`, `mutagenesis`, `oligo_annealing`, `pcr`, `diagnostic_digest`) and binds active or `@`-referenced commercial kit protocols.
2. **Closed-Loop Design & Optimization**: Runs deterministic design → independent in-silico simulation → multi-gate verification → structured diagnostic auto-repair (`ClosedLoopRefiner` for cloning/mutagenesis/oligo; `PcrClosedLoopOptimizer` for PCR/qPCR).
3. **Diagnostic Digest Optimization**: Sweeps single and double digests across agarose gel concentrations (`0.8%`–`2.0%`) to maximize intra-lane resolution and distinguish construct vs empty vector and inverted orientation.
4. **Autonomous Execution Deliverables**: Renders the multi-lane diagnostic gel, opens the verified construct/amplicon tab, saves disambiguated primers, exports and opens the full Markdown experimental design report (with gel SVG and CSV oligo sheet), and optionally records additive artifacts in Project Manager.
