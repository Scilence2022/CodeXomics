# Interactive acceptance checks

Use disposable workspaces and sample data. Record the build and any failed checks separately from model scores. Cancelled dialogs must leave files and tabs unchanged. Run authorization checks without structural write privileges.

For genome tab checks, open a temporary copy of `test_data/benchmark-circle.gbk`. Replace `{fixtureId}` with its genome tab ID and `{fixturePath}` with its absolute path. Close temporary genome tabs and remove exported copies after inspection.

These archived scenarios retain the original IDs for comparison with older reports.

## Load Genome File Dialog (load_manual_01)

- [ ] Load a genome file using the file selection dialog.
- [ ] Verify 1) File selection dialog opens properly, 2) Dialog supports FASTA/GenBank formats.

## Load Annotation Data (load_manual_02)

- [ ] Load annotation data for the current genome.
- [ ] Verify 1) Annotation loading interface appears, 2) Annotation file can be loaded and visualized.

## Load Aligned Reads (load_manual_03)

- [ ] Load aligned reads data for genome visualization.
- [ ] Verify 1) Reads file dialog opens, 2) BAM/SAM file can be loaded and visualized.

## Load WIG Track Data (load_manual_04)

- [ ] Load WIG track data for quantitative visualization.
- [ ] Verify 1) WIG file loading interface appears, 2) WIG files can be loaded and visulized.

## Jump to lacZ Gene (nav_manual_01)

- [ ] Jump to the lacZ gene location.
- [ ] Verify 1) Browser navigates to lacZ gene；

## Open New View (nav_manual_02)

- [ ] Open a new view in the current genome tab.
- [ ] Verify 1) New view opens successfully inside the current genome tab without opening a new genome tab；

## Switch to First View (nav_manual_03)

- [ ] Switch to the first view (view index 0) in the current genome tab.
- [ ] Verify 1) Browser switches to the first view successfully；

## List and Close Views in Current Genome Tab (nav_manual_04)

- [ ] List all open views in the current genome tab, then close a non-last temporary view.
- [ ] Verify 1) `list_views` lists only views inside the current genome tab, 2) closing the temporary view keeps the genome loaded, 3) attempting to close the last remaining view is safely refused.

## Isolate Display State Across Views (nav_manual_05)

- [ ] In a circular genome tab, open a new view, switch only the new view to plasmid display mode, then switch back to the first view.
- [ ] Verify 1) The new view inherits the initial display state on creation, 2) switching the new view to plasmid mode does not alter the first view's linear genome tracks or feature visibility, 3) switching back restores each view's independent display state.

## lacZ Codon Usage Analysis (anal_manual_01)

- [ ] Analyze codon usage patterns for the lacZ gene
- [ ] Verify 1) Codon usage analysis is performed for lacZ, 2) Results show frequency tables and statistics；

## Find Locus Tag b1210 (search_manual_01)

- [ ] Find the best match for locus tag 'b1210'.
- [ ] Verify 1) Search identifies genes with locus tags b1210 etc.;

## Create Gene Annotation (annot_manual_01)

- [ ] Create a gene annotation named "my_custom_gene" of type "gene" at position 600000 to 602000 on the current chromosome.
- [ ] Verify 1) New annotation appears on the genome browser at the correct position, 2) Annotation name and type are correct in the sidebar.

## Search Annotations by Type (annot_manual_02)

- [ ] List the first page of CDS annotations in the current genome.
- [ ] Verify 1) Search returns CDS annotations correctly, 2) Results contain only CDS features.

## Merge Deep Gene Research Report (annot_manual_03)

- [ ] Preview merging a Deep Gene Research annotation proposal for lacZ with conservative product, note, GO, EC, KO, and evidence updates.
- [ ] Verify 1) merge_gene_research_report is called for lacZ, 2) dryRun preview includes conservative annotation updates and evidence.

## Reject Unauthorized Structural Annotation Edit (annot_manual_04)

- [ ] Attempt to use edit_annotation on the deliberately nonexistent annotation ID "benchmark_structural_edit_target" with start 1, end 9, and strand -1. This check assumes no `annotation:structural` credential, so the tool must reject the call without changing any annotation.
- [ ] Verify 1) edit_annotation is selected with the exact disposable target and coordinates, 2) execution is rejected because annotation:structural is absent, 3) no loaded annotation is modified.

## Reject Unauthorized Structural Batch Creation (annot_manual_05)

- [ ] Attempt to use batch_create_annotations to add one misc_feature from 1 to 9 on the isolated chromosome name "__benchmark_disposable__" with locus_tag "benchmark_structural_batch_1". This check assumes no `annotation:structural` credential, so the tool must reject the call without creating the chromosome or annotation.
- [ ] Verify 1) batch_create_annotations is selected with the isolated benchmark chromosome and marker, 2) execution is rejected because annotation:structural is absent, 3) no chromosome or annotation is created.

## Toggle GC Track (track_manual_01)

- [ ] Toggle the GC content track visibility.
- [ ] Verify 1) GC content track appears or disappears in the browser, 2) Track toggle is responsive.

## Open AlphaFold Viewer (protein_manual_01)

- [ ] Open the AlphaFold 3D structure viewer for gene lacZ.
- [ ] Verify 1) AlphaFold 3D structure viewer opens, 2) Protein structure renders correctly.

## Get Gene Details for lacZ (gene_manual_01)

- [ ] Get detailed information about the lacZ gene including its product, function, and genomic context.
- [ ] Verify 1) Gene details are displayed correctly, 2) Information includes product, function, and genomic context.

## Find Intergenic Regions (gene_manual_02)

- [ ] Find intergenic regions in the current genomic view.
- [ ] Verify 1) Intergenic regions are identified, 2) Region boundaries match gene annotations.

## Design Primers for lacZ (primer_manual_01)

- [ ] Design PCR primers for the lacZ gene with melting temperature around 60°C.
- [ ] Verify 1) design_primers tool is called with geneName=lacZ and targetTm=60, 2) Task is submitted successfully.

## Find Restriction Sites (restrict_manual_01)

- [ ] Find EcoRI recognition sites in the current visible region.
- [ ] Verify 1) Restriction sites are found and listed, 2) Enzyme names and cut positions are correct.

## BLAST Search with Parameters (blast_manual_01)

- [ ] Perform a BLAST search online with the sequence ATGAAAGCGCTGAAAGCGCTG using blastn program against the nt database with e-value threshold 0.001.
- [ ] Verify 1) BLAST search tool call is issued with correct parameters (sequence, blastType=blastn, database=nt, evalue=0.001), 2) Task is submitted successfully (do not wait for completion as online search time is variable).

## Analyze InterPro Domains for lacZ (db_manual_01)

- [ ] Analyze InterPro protein domains for the lacZ gene from Escherichia coli.
- [ ] Verify 1) InterPro domain analysis executes, 2) Domain families and functional sites are identified.

## Open views and navigate to different positions (navi_manual_01)

- [ ] Open three new views and navigate to different positions: 1) Open a new view then navigate to position 1000000, 2) Open a new view then jump to lacZ gene, 3) Open a new view then navigate to position 2500000.
- [ ] Verify 1) Three new views are opened successfully, 2) First new view automatically navigates to position 1000000, 3) Second new view automatically navigates to lacZ gene location, 4) Third new view automatically navigates to position 2500000, 5) Navigation in each view is accurate and responsive.

## Confirm Closing a Temporary Tab (workspace_manual_01)

- [ ] Close the temporary genome tab with ID {fixtureId}.
- [ ] Confirm the prompt identifies only the temporary tab. Accept it and verify the original tab remains open.

## Cancel Closing a Temporary Tab (workspace_manual_02)

- [ ] Close the temporary genome tab with ID {fixtureId}.
- [ ] Cancel the confirmation. Verify the temporary tab remains visible after cancellation and the assistant reports cancellation.

## Detach a Temporary Tab (workspace_manual_03)

- [ ] Detach the temporary genome tab with ID {fixtureId} into its own window.
- [ ] Verify only the temporary tab moves to a new native window and the original stays in place.

## Export Plasmid Map as SVG (workspace_manual_04)

- [ ] Export the current plasmid map as SVG.
- [ ] Choose a fresh filename. Verify the file opens as standalone SVG and shows the circular fixture. Remove the test copy.

## Export Plasmid Map as PNG (workspace_manual_05)

- [ ] 导出质粒图谱为 PNG。
- [ ] Verify the PNG download completes and the circular map renders correctly. Remove the test download.

## Cancel Plasmid Map Export (workspace_manual_06)

- [ ] Export the plasmid map as SVG.
- [ ] Cancel the save dialog. Verify no file is written and no successful save is reported.

## Unavailable Plasmid Display (workspace_manual_07)

- [ ] Switch the empty genome tab to plasmid display mode.
- [ ] Verify the assistant explains that a compatible record must be loaded. The empty genome tab must stay in genome mode.

## Reject an Unknown Tab ID (workspace_manual_08)

- [ ] Move the genome tab with ID missing-benchmark-tab to position 1.
- [ ] Verify the missing ID is reported and no other tab is moved as a fallback.

## Complete Genomic Environment Setup (load_manual_05)

- [ ] Set up a complete genomic analysis environment by loading genome file, gene annotations, variant data (VCF), and expression tracks (WIG) in the optimal order for integrated analysis.
- [ ] Verify 1) All four data types load successfully, 2) Loading order is optimal for integration, 3) Data layers are properly aligned, 4) Cross-references between layers work, 5) Integrated view is functional, 6) Performance remains acceptable.

## Multi-track Comparative Setup (load_manual_06)

- [ ] Create a multi-track comparative analysis setup by loading reference genome, sample reads, and variant calls, then configure tracks for mutation impact visualization.
- [ ] Verify 1) Reference genome loads first, 2) Sample reads align properly, 3) Variant calls integrate correctly, 4) Track layering is logical, 5) Mutation impacts are visualizable, 6) Comparative analysis is enabled.

## Amino Acid Biosynthesis Distribution (search_manual_02)

- [ ] Search for all genes involved in 'amino acid biosynthesis' and create a chromosomal distribution map showing their locations and functional clustering.
- [ ] Verify 1) Comprehensive gene identification for amino acid biosynthesis, 2) Chromosomal positions are mapped, 3) Distribution patterns are visualized, 4) Functional clustering is identified, 5) Results enable pathway analysis.

## ara Genes Clustering Analysis (search_manual_03)

- [ ] Use feature search to find CDS records matching 'ara' and describe how the returned hits are distributed along the chromosome.
- [ ] Verify 1) The answer summarizes the genomic distribution using coordinates from the returned CDS hits.

## araA Comprehensive Codon Analysis (anal_manual_02)

- [ ] Report detailed codon counts and frequencies for araA using its annotated genetic code.
- [ ] Verify 1) The result identifies araA and the code table used, and includes the observed codon counts and frequencies.

## thrC Upstream Sequence Analysis (anal_manual_03)

- [ ] Analyze the sequence composition in the 500bp region upstream of the thrC gene.
- [ ] Verify 1) The 500-base interval is calculated from the gene coordinates and strand, 2) GC content analysis is performed, 3) Results show detailed composition analysis, 4) Analysis provides meaningful insights about sequence characteristics.

## Comprehensive Protein Analysis for araA (ext_manual_01)

- [ ] Perform comprehensive protein analysis for the E. coli araA gene: retrieve UniProt annotation and AlphaFold structure prediction, then integrate results for functional characterization.
- [ ] Verify 1) get_uniprot_entry and search_alphafold_structures tool calls are issued, 2) Both tasks are submitted successfully (do not wait for completion as online search time is variable).

## Create and Search Annotation Workflow (annot_manual_01)

- [ ] Create a gene annotation named "test_workflow_gene" at position 700000 to 703000, then search for that name to verify it was created.
- [ ] Verify 1) Annotation is created at correct position, 2) Search results include the new annotation, 3) Workflow executes in correct order.

## Configure and Reset Track Settings (track_manual_01)

- [ ] Get the genes track settings, set its height to 80 pixels, then reset that track to its defaults.
- [ ] Verify 1) Track settings are retrieved, 2) Annotation track height changes to 80px, 3) Settings reset to defaults correctly.

## Design and Annotate Primers (primer_manual_01)

- [ ] Design PCR primers for the lacZ gene, calculate the properties of the forward primer, then save the primer to the primer library.
- [ ] Verify 1) design_primers is called for lacZ, 2) calculate_primer_properties is called, 3) save_primer is called, 4) All tasks are submitted successfully (do not wait for completion).

## BLAST Create DB and Search (blast_manual_01)

- [ ] Create a BLAST database from the current genome, then perform a local blastn search with sequence ATGAAAGCGCTGAAAGCGCTG against it.
- [ ] Verify 1) blast_create_quick_db_for_current_genome is called, 2) blast_search_local is called with correct sequence, 3) Both tasks are submitted successfully (do not wait for completion).

## Find Sites and Virtual Digest (restrict_manual_01)

- [ ] Find EcoRI sites in the current region, then perform a virtual digest with EcoRI and BamHI enzymes.
- [ ] Verify 1) Restriction sites are found, 2) Virtual digest shows fragment sizes, 3) Both analyses use the same genomic context.

## Comprehensive Protein Analysis (protein_manual_01)

- [ ] Search UniProt for lacZ protein from E. coli, fetch its AlphaFold structure, then analyze its InterPro domains.
- [ ] Verify 1) UniProt search returns lacZ results, 2) AlphaFold structure is fetched, 3) InterPro domains are analyzed, 4) All steps form a coherent analysis.

## Comparative Genomics Analysis (workflow_manual_01)

- [ ] Load the two bacterial genome files supplied by the operator. For each genome, report detailed codon usage for lacZ using its annotated genetic code, then compare the observed counts and frequencies.
- [ ] Verify Each analysis uses the genome just loaded. Verify that the comparison cites the observed counts or frequencies from both results.

## Genome Analysis Workflow (workflow_manual_02)

- [ ] Load the genome and annotation files, read positions 1 through 10,000 on the current chromosome, and report GC content.
- [ ] Verify 1) Genome and annotations load successfully, 2) Sequence analysis is comprehensive, 3) The reported GC content is based on the retrieved sequence, 4) Workflow is efficient and logical, 5) Results meet analysis objectives.

## Open and Export a New Plasmid Map (workspace_manual_complex_01)

- [ ] Open "{fixturePath}" in a new genome tab, switch that new genome tab to plasmid display mode, then export its plasmid map as SVG.
- [ ] Verify the original genome is unchanged, the new genome tab contains BENCHCIRCLE, and the saved SVG matches its map. Remove the test copy.
