#!/usr/bin/env python3
"""
Generate high-fidelity, biologically realistic benchmark datasets for CodeXomics
anchored to test_data/ECOLI.gbk (Escherichia coli K-12 MG1655, LOCUS COLI-K12, 4,641,652 bp).

Usage:
    python3 scripts/generate-benchmark-datasets.py [--output-dir test_data] [--seed 20260401]
"""

import argparse
import math
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple


COMPLEMENT_TABLE = str.maketrans("ACGTacgtNn", "TGCAtgcaNn")

# Key loci frequently queried in AutomaticSimpleSuite / AutomaticComplexSuite
BENCHMARK_GENES = {
    "thrL", "thrA", "thrB", "thrC",
    "araB", "araA", "araD",
    "lacA", "lacY", "lacZ", "lacI",
    "galK", "galT", "galE", "galM",
    "ompA",
    "trpE", "trpD", "trpC", "trpB", "trpA",
    "gyrA", "gyrB",
    "recA",
    "dnaA", "dnaN",
    "rpoB", "rpoC",
    "lysC",
}

BENCHMARK_REGIONS = [
    ("thrLABC", 1, 12000),
    ("araBAD", 65000, 72500),
    ("lacZYA", 360000, 369500),
    ("galETKM", 786500, 792500),
    ("ompA", 1017500, 1021500),
    ("trpEDCBA", 1315500, 1323500),
    ("gyrA", 2335500, 2341000),
    ("recA", 2821500, 2825000),
    ("dnaA_oriC", 3881000, 3885500),
    ("rpoBC", 4180500, 4186500),
    ("lysC", 4230500, 4234500),
]


@dataclass
class GeneFeature:
    name: str
    locus_tag: str
    start: int  # 1-based inclusive
    end: int    # 1-based inclusive
    strand: int  # +1 or -1
    product: str = ""


def revcomp(seq: str) -> str:
    return seq.translate(COMPLEMENT_TABLE)[::-1]


def parse_ecoli_genbank(gbk_path: Path) -> Tuple[str, str, List[GeneFeature]]:
    """Parse LOCUS name, full uppercase DNA sequence, and gene/CDS annotations from ECOLI.gbk."""
    chrom = "COLI-K12"
    genes: List[GeneFeature] = []
    products_by_key: Dict[Tuple[int, int, int], str] = {}
    seq_chunks: List[str] = []

    in_features = False
    in_origin = False
    current_type: Optional[str] = None
    current_loc: Optional[str] = None
    current_qualifiers: Dict[str, str] = {}
    last_qual_key: Optional[str] = None

    loc_re = re.compile(r"(complement\()?(?:join\()?(\d+)\.\.(\d+)")

    def flush_feature():
        nonlocal current_type, current_loc, current_qualifiers
        if not current_type or not current_loc:
            return
        m = loc_re.search(current_loc)
        if not m:
            return
        strand = -1 if m.group(1) else 1
        start = int(m.group(2))
        end = int(m.group(3))
        if start > end:
            start, end = end, start
        if current_type == "gene":
            name = current_qualifiers.get("gene") or current_qualifiers.get("locus_tag") or f"gene_{start}"
            locus_tag = current_qualifiers.get("locus_tag", name)
            genes.append(GeneFeature(name=name, locus_tag=locus_tag, start=start, end=end, strand=strand))
        elif current_type == "CDS":
            prod = current_qualifiers.get("product", "")
            if prod:
                products_by_key[(start, end, strand)] = prod

    with gbk_path.open("r", encoding="latin-1") as fh:
        for raw_line in fh:
            if raw_line.startswith("LOCUS"):
                parts = raw_line.split()
                if len(parts) >= 2:
                    chrom = parts[1]
                continue
            if raw_line.startswith("FEATURES"):
                in_features = True
                continue
            if raw_line.startswith("ORIGIN"):
                flush_feature()
                in_features = False
                in_origin = True
                continue
            if raw_line.startswith("//"):
                break

            if in_origin:
                seq_chunks.append("".join(ch for ch in raw_line if ch.isalpha()))
                continue

            if in_features:
                if len(raw_line) > 5 and raw_line[:5] == "     " and raw_line[5] != " ":
                    flush_feature()
                    current_type = raw_line[5:21].strip()
                    current_loc = raw_line[21:].strip()
                    current_qualifiers = {}
                    last_qual_key = None
                elif raw_line.startswith("                     ") and current_type in ("gene", "CDS"):
                    content = raw_line[21:].strip()
                    if content.startswith("/"):
                        if "=" in content:
                            k, v = content[1:].split("=", 1)
                            v = v.strip().strip('"')
                            if k not in current_qualifiers:
                                current_qualifiers[k] = v
                            last_qual_key = k
                        else:
                            last_qual_key = None
                    elif last_qual_key and last_qual_key in ("product",):
                        current_qualifiers[last_qual_key] += " " + content.strip('"')

    sequence = "".join(seq_chunks).upper()
    genes.sort(key=lambda g: (g.start, g.end))
    for g in genes:
        g.product = products_by_key.get((g.start, g.end, g.strand), "hypothetical protein")

    return chrom, sequence, genes


def infer_operons(genes: List[GeneFeature]) -> List[dict]:
    """Group consecutive same-strand genes into realistic RegulonDB-style operons."""
    if not genes:
        return []

    operons = []
    cur: List[GeneFeature] = [genes[0]]

    def flush(group: List[GeneFeature], idx: int):
        first = group[0]
        last = group[-1]
        names = [g.name for g in group]
        if len(names) == 1:
            op_name = names[0]
        else:
            # Classic E. coli operon naming when sharing 3-letter prefix (e.g. thrLABC, lacZYA)
            prefix = names[0][:3]
            if len(prefix) == 3 and all(n.startswith(prefix) and len(n) == 4 for n in names):
                suffixes = "".join(n[3] for n in (names if first.strand == 1 else reversed(names)))
                op_name = prefix + suffixes
            else:
                ordered = names if first.strand == 1 else list(reversed(names))
                op_name = "-".join(ordered[:4]) + ("..." if len(ordered) > 4 else "")

        has_benchmark_gene = any(n in BENCHMARK_GENES for n in names)
        if has_benchmark_gene or len(names) >= 3:
            conf = "C"
            ev = "[IDA|HDA|IMP]"
        elif len(names) == 2:
            conf = "S"
            ev = "[HDA|GEA]"
        else:
            conf = "W"
            ev = "[COMP-AINF]"

        operons.append({
            "id": f"RDBECOLIOPC{idx:05d}",
            "name": op_name,
            "start": first.start,
            "end": last.end,
            "strand": "forward" if first.strand == 1 else "reverse",
            "count": len(names),
            "genes": names if first.strand == 1 else list(reversed(names)),
            "evidence": ev,
            "confidence": conf,
        })

    for g in genes[1:]:
        prev = cur[-1]
        gap = g.start - prev.end
        # Same strand and compact intergenic spacing (or shared 3-letter prefix within 300 bp)
        shared_prefix = len(g.name) >= 3 and len(prev.name) >= 3 and g.name[:3] == prev.name[:3]
        max_gap = 300 if shared_prefix else 120
        if g.strand == prev.strand and -50 <= gap <= max_gap and len(cur) < 12:
            cur.append(g)
        else:
            flush(cur, len(operons) + 1)
            cur = [g]

    flush(cur, len(operons) + 1)
    return operons


def write_operon_tsv(out_path: Path, operons: List[dict]) -> None:
    """Write RegulonDB-compatible 9-column OperonSet.tsv."""
    lines = [
        "# RegulonDB-format Operon Dataset (simulated from ECOLI.gbk COLI-K12)",
        "# Generated by scripts/generate-benchmark-datasets.py",
        "# Columns:",
        "# 1)operonId\t2)operonName\t3)firstGeneLeftPos\t4)lastGeneRightPos\t5)strand\t6)numberOfGenes\t7)operonGenes\t8)operonEvidence\t9)confidenceLevel",
        "1)operonId\t2)operonName\t3)firstGeneLeftPos\t4)lastGeneRightPos\t5)strand\t6)numberOfGenes\t7)operonGenes\t8)operonEvidence\t9)confidenceLevel",
    ]
    for op in operons:
        lines.append(
            f"{op['id']}\t{op['name']}\t{op['start']}\t{op['end']}\t{op['strand']}\t"
            f"{op['count']}\t{';'.join(op['genes'])}\t{op['evidence']}\t{op['confidence']}"
        )
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def generate_wigs(out_dir: Path, chrom: str, seq: str, genes: List[GeneFeature], operons: List[dict], rng: random.Random) -> Dict[str, int]:
    """Generate 6 realistic genome-wide WIG tracks aligned to COLI-K12."""
    genome_len = len(seq)
    step = 250
    n_bins = genome_len // step
    stats: Dict[str, int] = {}

    # Assign realistic log-normal expression levels per operon
    operon_expr: Dict[str, float] = {}
    for op in operons:
        is_high = any(
            g in BENCHMARK_GENES or g.startswith(("rrs", "rrl", "rpl", "rps", "tuf", "omp"))
            for g in op["genes"]
        )
        base_expr = rng.lognormvariate(3.4, 0.55) if is_high else rng.lognormvariate(1.4, 1.05)
        operon_expr[op["id"]] = min(180.0, max(0.2, base_expr))

    # Build bin arrays for RNAP ChIP-seq (sample.wig), Sigma70/promoter ChIP-seq (chipseq_test.wig),
    # and RNA-seq expression (another_sample.wig)
    rnap = [max(0.05, rng.gauss(0.45, 0.18)) for _ in range(n_bins)]
    promoter = [max(0.02, rng.gauss(0.25, 0.12)) for _ in range(n_bins)]
    rnaseq = [max(0.05, rng.gauss(0.30, 0.15)) for _ in range(n_bins)]

    # Populate gene-body and promoter signals from operons
    for op in operons:
        expr = operon_expr[op["id"]]
        start_bin = max(0, (op["start"] - 1) // step)
        end_bin = min(n_bins - 1, (op["end"] - 1) // step)
        tss_pos = op["start"] if op["strand"] == "forward" else op["end"]
        tss_bin = min(n_bins - 1, max(0, (tss_pos - 1) // step))

        # RNA-seq: flat-ish plateau across operon with slight 5'->3' decay and noise
        span_bins = max(1, end_bin - start_bin + 1)
        for b in range(start_bin, end_bin + 1):
            frac = (b - start_bin) / span_bins
            if op["strand"] == "reverse":
                frac = 1.0 - frac
            gradient = 1.15 - 0.30 * frac
            val = expr * gradient * rng.uniform(0.82, 1.18)
            rnaseq[b] = max(rnaseq[b], val)

            # RNAP ChIP-seq: moderate body enrichment + strong 5' pause peak
            rnap_body = (expr ** 0.55) * 1.1 * rng.uniform(0.80, 1.20)
            rnap[b] += rnap_body

        # Promoter peak at TSS (Gaussian across +-3 bins)
        peak_amp = (expr ** 0.60) * 1.6
        prom_amp = (expr ** 0.65) * 2.1
        for delta in range(-4, 5):
            idx = tss_bin + delta
            if 0 <= idx < n_bins:
                g_weight = math.exp(-0.5 * (delta / 1.15) ** 2)
                rnap[idx] += peak_amp * g_weight
                promoter[idx] += prom_amp * math.exp(-0.5 * (delta / 0.9) ** 2)

    # Write fixedStep WIGs
    def write_fixed(filename: str, header: str, values: List[float]):
        lines = [
            header,
            f"fixedStep chrom={chrom} start=1 step={step} span={step}",
        ]
        lines.extend(f"{v:.2f}" for v in values)
        (out_dir / filename).write_text("\n".join(lines) + "\n", encoding="utf-8")
        stats[filename] = len(values)

    write_fixed(
        "sample.wig",
        'track type=wiggle_0 name="Sample ChIP-seq" description="Simulated E. coli K-12 RNAP ChIP-seq enrichment across COLI-K12" color=0,114,178',
        rnap,
    )
    write_fixed(
        "chipseq_test.wig",
        'track type=wiggle_0 name="ChIP-seq H3K4me3" description="Simulated promoter-proximal ChIP-seq peaks across COLI-K12" color=255,128,0',
        promoter,
    )
    write_fixed(
        "another_sample.wig",
        'track type=wiggle_0 name="RNA-seq Expression" description="Simulated E. coli K-12 RNA-seq expression (RPKM) across COLI-K12" color=213,94,0',
        rnaseq,
    )

    # VariableStep accessibility peaks (variable_sample.wig) and replicate ChIP-seq (duplicate_name.wig)
    # Select promoter TSS centers from benchmark operons + 420 evenly/randomly distributed operons
    selected_tss: List[Tuple[int, float]] = []
    seen_bins = set()
    for op in operons:
        is_bench = any(g in BENCHMARK_GENES for g in op["genes"])
        if is_bench or rng.random() < 0.16:
            tss = op["start"] if op["strand"] == "forward" else op["end"]
            bkey = tss // 1500
            if bkey in seen_bins and not is_bench:
                continue
            seen_bins.add(bkey)
            amp = rng.uniform(8.0, 22.0) if is_bench else rng.uniform(2.5, 16.0)
            selected_tss.append((max(250, min(genome_len - 250, tss)), amp))

    selected_tss.sort(key=lambda x: x[0])

    var_points: List[Tuple[int, float]] = []
    dup_points: List[Tuple[int, float]] = []
    last_var_pos = 0
    last_dup_pos = 0

    for center, amp in selected_tss:
        # 50 bp span bins across +-400 bp around peak center
        base_pos = (center // 50) * 50 + 1
        for offset in range(-400, 401, 50):
            pos = base_pos + offset
            if pos < 1 or pos + 50 > genome_len:
                continue
            sigma = 150.0
            val = 0.4 + amp * math.exp(-0.5 * (offset / sigma) ** 2) * rng.uniform(0.88, 1.12)
            if pos > last_var_pos:
                var_points.append((pos, val))
                last_var_pos = pos
            # Replicate 2 in duplicate_name.wig (slightly different subset + replicate noise)
            if pos > last_dup_pos and abs(offset) <= 300:
                dup_val = max(0.2, val * rng.uniform(0.78, 1.22) + rng.gauss(0.0, 0.35))
                dup_points.append((pos, dup_val))
                last_dup_pos = pos

    def write_variable(filename: str, header: str, span: int, points: List[Tuple[int, float]], fmt: str = "{:.2f}"):
        lines = [header, f"variableStep chrom={chrom} span={span}"]
        for pos, val in points:
            lines.append(f"{pos} {fmt.format(val)}")
        (out_dir / filename).write_text("\n".join(lines) + "\n", encoding="utf-8")
        stats[filename] = len(points)

    write_variable(
        "variable_sample.wig",
        'track type=wiggle_0 name="Variable Step Data" description="Simulated regulatory accessibility peaks across COLI-K12" color=0,158,115',
        50,
        var_points,
    )
    write_variable(
        "duplicate_name.wig",
        'track type=wiggle_0 name="Sample ChIP-seq" description="Replicate ChIP-seq dataset with duplicate track name across COLI-K12" color=0,200,83',
        50,
        dup_points,
    )

    # DNA Methylation (methylation_test.wig): real Dam (GATC) motifs scanned from ECOLI.gbk!
    # Hypomethylated pockets near oriC (3.88Mb) and selected regulatory regions
    hypo_windows = [
        (3880000, 3885000),  # oriC / dnaA hemimethylation
        (366000, 367000),    # lac promoter/operator
        (1, 600),            # thrL leader
        (4233000, 4234000),  # lysC upstream
    ]
    meth_points: List[Tuple[int, float]] = []
    idx = seq.find("GATC", 0)
    while idx != -1:
        pos1 = idx + 1  # 1-based start of GATC
        in_hypo = any(lo <= pos1 <= hi for lo, hi in hypo_windows)
        if in_hypo:
            beta = min(0.99, max(0.05, rng.gauss(0.32, 0.16)))
        elif rng.random() < 0.03:
            beta = min(0.99, max(0.05, rng.gauss(0.28, 0.15)))
        else:
            beta = min(0.99, max(0.55, rng.gauss(0.90, 0.06)))
        meth_points.append((pos1, beta))
        idx = seq.find("GATC", idx + 4)

    write_variable(
        "methylation_test.wig",
        'track type=wiggle_0 name="DNA Methylation" description="Simulated Dam (GATC) DNA methylation levels across COLI-K12" color=0,128,255',
        4,
        meth_points,
        fmt="{:.3f}",
    )

    return stats


def write_chopchop_bed(out_path: Path, chrom: str, seq: str, genes: List[GeneFeature], rng: random.Random) -> int:
    """Scan real SpCas9 (20nt + NGG) sgRNA targets from ECOLI.gbk and write BED9 CHOPCHOP-Design.bed."""
    gene_by_name = {g.name: g for g in genes}
    # Priority target genes (dense tiling) + sample of additional genome-wide genes
    priority_names = ["lysC", "lacZ", "thrA", "thrB", "thrC", "dnaA", "rpoB", "gyrA", "recA", "trpA", "araB", "galK", "ompA"]
    target_genes: List[Tuple[GeneFeature, int]] = []
    used = set()
    for name in priority_names:
        if name in gene_by_name:
            target_genes.append((gene_by_name[name], 35 if name in ("lysC", "lacZ") else 18))
            used.add(name)

    # Add 40 distributed genes across the chromosome (4 sgRNAs each)
    stride = max(1, len(genes) // 40)
    for g in genes[::stride]:
        if g.name not in used and (g.end - g.start) >= 300:
            target_genes.append((g, 4))
            used.add(g.name)

    bed_records = []

    def score_guide(spacer: str) -> int:
        gc = (spacer.count("G") + spacer.count("C")) / 20.0
        # Optimal GC around 50-55%, penalize poly-T (TTTT terminator) and extreme GC
        gc_score = max(0.0, 1.0 - abs(gc - 0.52) * 2.4)
        poly_t_pen = 0.35 if "TTTT" in spacer else 0.0
        seed_g = 0.08 if spacer[-1] == "G" else 0.0
        raw = max(0.10, min(0.98, 0.25 + 0.65 * gc_score + seed_g - poly_t_pen + rng.uniform(-0.06, 0.06)))
        return int(round(raw * 1000))

    for g, limit in target_genes:
        region_start = max(0, g.start - 1)
        region_end = min(len(seq), g.end)
        sub = seq[region_start:region_end]
        candidates = []

        # Plus strand: 20bp spacer + NGG
        for i in range(0, len(sub) - 23):
            if sub[i + 21:i + 23] == "GG":
                spacer = sub[i:i + 20]
                if "N" not in spacer:
                    sc = score_guide(spacer)
                    start0 = region_start + i
                    end0 = start0 + 23
                    candidates.append((sc, start0, end0, "+", start0, start0 + 20, spacer))

        # Minus strand: CCN + 20bp spacer
        for i in range(0, len(sub) - 23):
            if sub[i:i + 2] == "CC":
                spacer = revcomp(sub[i + 3:i + 23])
                if "N" not in spacer:
                    sc = score_guide(spacer)
                    start0 = region_start + i
                    end0 = start0 + 23
                    candidates.append((sc, start0, end0, "-", start0 + 3, end0, spacer))

        # Pick top-scoring well-spaced targets
        candidates.sort(key=lambda x: x[0], reverse=True)
        picked = []
        for cand in candidates:
            if all(abs(cand[1] - p[1]) >= 25 for p in picked):
                picked.append(cand)
                if len(picked) >= limit:
                    break

        picked.sort(key=lambda x: x[1])
        for rank, (sc, start0, end0, strand, tstart, tend, spacer) in enumerate(picked, 1):
            rgb = "0,158,115" if sc >= 700 else ("230,159,0" if sc >= 450 else "213,94,0")
            name = f"{g.name}_sgRNA_{rank:02d}"
            bed_records.append((start0, end0, f"{chrom}\t{start0}\t{end0}\t{name}\t{sc}\t{strand}\t{tstart}\t{tend}\t{rgb}"))

    bed_records.sort(key=lambda r: (r[0], r[1]))
    lines = [
        'track name=CHOPCHOP description=lysC visibility="pack" itemRgb="On"',
        "# High-fidelity CRISPR SpCas9 (NGG) sgRNA targets scanned from ECOLI.gbk (COLI-K12)",
    ] + [r[2] for r in bed_records]
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return len(bed_records)


def generate_vcf_variants(chrom: str, seq: str, genes: List[GeneFeature], rng: random.Random) -> List[dict]:
    """Generate realistic SNPs and small INDELs anchored to exact reference bases in ECOLI.gbk."""
    genome_len = len(seq)
    gene_by_name = {g.name: g for g in genes}
    transitions = {"A": "G", "G": "A", "C": "T", "T": "C"}
    transversions = {
        "A": ["C", "T"], "G": ["C", "T"], "C": ["A", "G"], "T": ["A", "G"]
    }

    # Helper to find gene overlapping a 1-based position
    starts = [g.start for g in genes]
    import bisect

    def find_gene(pos1: int) -> Optional[GeneFeature]:
        idx = bisect.bisect_right(starts, pos1) - 1
        if 0 <= idx < len(genes) and genes[idx].start <= pos1 <= genes[idx].end:
            return genes[idx]
        return None

    positions_plan: List[Tuple[int, str, Optional[str]]] = []

    # 1. Curated variants inside key benchmark genes (SNPs + indels)
    curated_genes = ["thrA", "thrB", "thrC", "araB", "lacZ", "lacY", "lacI", "galK", "ompA", "trpA", "gyrA", "recA", "dnaA", "rpoB", "lysC"]
    for gname in curated_genes:
        g = gene_by_name.get(gname)
        if not g:
            continue
        length = g.end - g.start
        n_vars = 5 if gname in ("lacZ", "lysC", "rpoB", "gyrA", "thrA") else 3
        for k in range(n_vars):
            pos1 = g.start + int((k + 1) * length / (n_vars + 1))
            vtype = "DEL" if (k == n_vars - 1 and gname in ("lacZ", "thrA", "araB")) else (
                "INS" if (k == n_vars - 1 and gname in ("lysC", "ompA")) else "SNP"
            )
            positions_plan.append((pos1, vtype, gname))

    # 2. ~240 genome-wide variants across the 4.64 Mb chromosome
    for _ in range(240):
        pos1 = rng.randint(500, genome_len - 500)
        r = rng.random()
        vtype = "SNP" if r < 0.84 else ("INS" if r < 0.92 else "DEL")
        positions_plan.append((pos1, vtype, None))

    # Deduplicate and sort
    positions_plan.sort(key=lambda x: x[0])
    variants: List[dict] = []
    last_pos = -100

    for pos1, vtype, forced_gene in positions_plan:
        if pos1 - last_pos < 80:
            continue
        ref_base = seq[pos1 - 1]
        if ref_base not in "ACGT":
            continue

        if vtype == "SNP":
            # Realistic Ti/Tv ~ 2.1
            alt = transitions[ref_base] if rng.random() < 0.68 else rng.choice(transversions[ref_base])
            ref = ref_base
        elif vtype == "INS":
            ins_len = rng.choice([1, 1, 2, 3])
            ins_seq = "".join(rng.choice("ACGT") for _ in range(ins_len))
            ref = ref_base
            alt = ref_base + ins_seq
        else:  # DEL
            del_len = rng.choice([1, 1, 2, 3])
            if pos1 + del_len >= genome_len:
                continue
            ref = seq[pos1 - 1:pos1 + del_len]
            if any(b not in "ACGT" for b in ref):
                continue
            alt = ref_base

        g = find_gene(pos1)
        gname = forced_gene or (g.name if g else "intergenic")
        dp = rng.randint(28, 95)
        is_low_qual = rng.random() < 0.06 and forced_gene is None
        af = rng.uniform(0.22, 0.42) if is_low_qual else rng.choice([rng.uniform(0.88, 1.0), rng.uniform(0.45, 0.65)])
        alt_cnt = max(2, int(round(dp * af)))
        ref_cnt = max(0, dp - alt_cnt)
        af_actual = alt_cnt / dp
        gt = "1/1" if af_actual >= 0.80 else "0/1"
        qual = round(rng.uniform(18.0, 29.0), 1) if is_low_qual else round(rng.uniform(90.0, 999.0), 1)
        flt = "LowQual" if is_low_qual else "PASS"
        mq = round(rng.uniform(42.0, 60.0), 1)
        gq = min(99, int(qual / 3))
        if g is None:
            eff = "intergenic_region"
        elif vtype == "SNP":
            eff = rng.choice(["missense_variant", "synonymous_variant", "missense_variant"])
        elif len(ref) % 3 == len(alt) % 3:
            eff = "inframe_indel"
        else:
            eff = "frameshift_variant"

        variants.append({
            "chrom": chrom,
            "pos": pos1,
            "id": f"var_{len(variants) + 1:04d}",
            "ref": ref,
            "alt": alt,
            "qual": qual,
            "filter": flt,
            "type": vtype,
            "dp": dp,
            "ref_cnt": ref_cnt,
            "alt_cnt": alt_cnt,
            "af": af_actual,
            "mq": mq,
            "gene": gname,
            "eff": eff,
            "gt": gt,
            "gq": gq,
        })
        last_pos = pos1

    return variants


def write_vcf(out_path: Path, chrom: str, genome_len: int, variants: List[dict]) -> None:
    lines = [
        "##fileformat=VCFv4.2",
        "##source=CodeXomics-Benchmark-Dataset-Generator",
        f"##contig=<ID={chrom},length={genome_len}>",
        '##FILTER=<ID=PASS,Description="All filters passed">',
        '##FILTER=<ID=LowQual,Description="Low variant quality score (QUAL < 30)">',
        '##INFO=<ID=DP,Number=1,Type=Integer,Description="Total read depth">',
        '##INFO=<ID=AF,Number=A,Type=Float,Description="Allele frequency">',
        '##INFO=<ID=MQ,Number=1,Type=Float,Description="RMS mapping quality">',
        '##INFO=<ID=TYPE,Number=1,Type=String,Description="Variant type (SNP, INS, DEL)">',
        '##INFO=<ID=GENE,Number=1,Type=String,Description="Overlapping E. coli gene or intergenic">',
        '##INFO=<ID=EFF,Number=1,Type=String,Description="Predicted variant effect">',
        '##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">',
        '##FORMAT=<ID=DP,Number=1,Type=Integer,Description="Read depth">',
        '##FORMAT=<ID=AD,Number=R,Type=Integer,Description="Allelic depths for ref and alt alleles">',
        '##FORMAT=<ID=GQ,Number=1,Type=Integer,Description="Genotype quality">',
        "#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\t1655_C10",
    ]
    for v in variants:
        info = f"DP={v['dp']};AF={v['af']:.3f};MQ={v['mq']:.1f};TYPE={v['type']};GENE={v['gene']};EFF={v['eff']}"
        sample = f"{v['gt']}:{v['dp']}:{v['ref_cnt']},{v['alt_cnt']}:{v['gq']}"
        lines.append(
            f"{v['chrom']}\t{v['pos']}\t{v['id']}\t{v['ref']}\t{v['alt']}\t"
            f"{v['qual']:.1f}\t{v['filter']}\t{info}\tGT:DP:AD:GQ\t{sample}"
        )
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def mutate_read(
    seq: str,
    start0: int,
    read_len: int,
    local_variants: List[dict],
    rng: random.Random,
) -> Tuple[str, str]:
    """Extract a realistic 150 bp read starting at 0-based start0, applying variant alleles and sequencing errors."""
    genome_len = len(seq)
    if start0 < 0 or start0 + read_len + 10 >= genome_len:
        start0 = max(0, min(genome_len - read_len - 1, start0))
        return seq[start0:start0 + read_len], f"{read_len}M"

    # Check if a single overlapping variant should be embedded in this read
    chosen_var = None
    for v in local_variants:
        v0 = v["pos"] - 1
        if start0 + 10 <= v0 <= start0 + read_len - 15:
            if rng.random() < v["af"]:
                chosen_var = v
                break

    if chosen_var is None:
        rseq = list(seq[start0:start0 + read_len])
        cigar = f"{read_len}M"
    else:
        v0 = chosen_var["pos"] - 1
        rel = v0 - start0
        if chosen_var["type"] == "SNP":
            rseq = list(seq[start0:start0 + read_len])
            rseq[rel] = chosen_var["alt"]
            cigar = f"{read_len}M"
        elif chosen_var["type"] == "INS":
            ins_bases = chosen_var["alt"][1:]
            ins_len = len(ins_bases)
            left = seq[start0:v0 + 1]
            right_len = read_len - len(left) - ins_len
            right = seq[v0 + 1:v0 + 1 + right_len]
            rseq = list(left + ins_bases + right)
            cigar = f"{len(left)}M{ins_len}I{right_len}M"
        else:  # DEL
            del_len = len(chosen_var["ref"]) - 1
            left = seq[start0:v0 + 1]
            right_len = read_len - len(left)
            right = seq[v0 + 1 + del_len:v0 + 1 + del_len + right_len]
            rseq = list(left + right)
            cigar = f"{len(left)}M{del_len}D{right_len}M"

    # Inject ~0.18% realistic Illumina sequencing errors (biased toward 3' end)
    alt_bases = {"A": "CGT", "C": "AGT", "G": "ACT", "T": "ACG"}
    for i in range(len(rseq)):
        err_prob = 0.0008 if i < 110 else 0.0045
        if rng.random() < err_prob and rseq[i] in alt_bases:
            rseq[i] = rng.choice(alt_bases[rseq[i]])

    return "".join(rseq), cigar


def generate_qual_string(read_len: int, rng: random.Random) -> str:
    """Realistic Illumina Phred+33 quality string with mild 3' decay."""
    chars = []
    for i in range(read_len):
        if i < 115:
            q = rng.randint(33, 39)
        else:
            q = rng.randint(25, 36)
        chars.append(chr(33 + q))
    return "".join(chars)


def generate_bam(
    out_bam: Path,
    chrom: str,
    seq: str,
    variants: List[dict],
    rng: random.Random,
) -> int:
    """Generate a real coordinate-sorted, indexed BGZF BAM (1655_C10.sorted.bam + .bai) via samtools."""
    samtools = shutil.which("samtools")
    if not samtools:
        raise RuntimeError("samtools is required to build 1655_C10.sorted.bam and .bai")

    genome_len = len(seq)
    read_len = 150

    # Index variants by 5 kb bucket for fast lookup
    var_buckets: Dict[int, List[dict]] = {}
    for v in variants:
        b = (v["pos"] - 1) // 5000
        var_buckets.setdefault(b, []).append(v)

    def nearby_variants(pos0: int) -> List[dict]:
        b = pos0 // 5000
        res = []
        for k in (b - 1, b, b + 1):
            if k in var_buckets:
                res.extend(var_buckets[k])
        return res

    # Plan paired-end read fragments: (start0, insert_size)
    fragments: List[Tuple[int, int]] = []

    # 1. Deep coverage (~22x) over all benchmark loci
    for _label, r_start, r_end in BENCHMARK_REGIONS:
        region_bp = r_end - r_start
        n_pairs = int((region_bp * 22) / (2 * read_len))
        for _ in range(n_pairs):
            ins = int(max(240, min(520, rng.gauss(350, 40))))
            pos0 = rng.randint(max(0, r_start - 1), max(0, min(genome_len - ins - 10, r_end - ins)))
            fragments.append((pos0, ins))

    # 2. Local coverage pileup (~14 pairs) over every variant in the VCF so every variant has real BAM support
    for v in variants:
        v0 = v["pos"] - 1
        for _ in range(14):
            ins = int(max(240, min(500, rng.gauss(340, 35))))
            # Position either R1 or R2 over the variant
            if rng.random() < 0.5:
                pos0 = v0 - rng.randint(15, read_len - 20)
            else:
                pos0 = v0 - ins + rng.randint(20, read_len - 15)
            pos0 = max(0, min(genome_len - ins - 10, pos0))
            fragments.append((pos0, ins))

    # 3. Genome-wide uniform background (~1 pair per 1,800 bp across all 4.64 Mb)
    for base_pos in range(100, genome_len - 600, 1800):
        ins = int(max(240, min(500, rng.gauss(350, 40))))
        pos0 = max(0, min(genome_len - ins - 10, base_pos + rng.randint(0, 1200)))
        fragments.append((pos0, ins))

    with tempfile.TemporaryDirectory() as tmpdir:
        sam_path = Path(tmpdir) / "reads.sam"
        raw_bam = Path(tmpdir) / "reads.raw.bam"

        with sam_path.open("w", encoding="ascii") as sfh:
            sfh.write("@HD\tVN:1.6\tSO:unsorted\n")
            sfh.write(f"@SQ\tSN:{chrom}\tLN:{genome_len}\n")
            sfh.write("@RG\tID:1655_C10\tSM:1655_C10\tPL:ILLUMINA\tLB:lib_ecoli_k12\n")
            sfh.write("@PG\tID:codexomics-sim\tPN:generate-benchmark-datasets\tVN:1.0\n")

            read_count = 0
            for idx, (pos0, ins) in enumerate(fragments, 1):
                qname = f"ECOLI_1655C10:{idx:06d}"
                r1_start0 = pos0
                r2_start0 = pos0 + ins - read_len
                if r2_start0 + read_len + 10 >= genome_len:
                    continue

                lvars = nearby_variants(r1_start0)
                r1_seq, r1_cigar = mutate_read(seq, r1_start0, read_len, lvars, rng)
                r2_seq, r2_cigar = mutate_read(seq, r2_start0, read_len, lvars, rng)

                r1_qual = generate_qual_string(len(r1_seq), rng)
                r2_qual = generate_qual_string(len(r2_seq), rng)
                mapq = 60 if rng.random() > 0.04 else rng.randint(25, 55)

                # Paired-end FR: R1 forward (flag 99), R2 reverse (flag 147)
                sfh.write(
                    f"{qname}\t99\t{chrom}\t{r1_start0 + 1}\t{mapq}\t{r1_cigar}\t=\t{r2_start0 + 1}\t{ins}\t"
                    f"{r1_seq}\t{r1_qual}\tRG:Z:1655_C10\n"
                )
                sfh.write(
                    f"{qname}\t147\t{chrom}\t{r2_start0 + 1}\t{mapq}\t{r2_cigar}\t=\t{r1_start0 + 1}\t{-ins}\t"
                    f"{r2_seq}\t{r2_qual}\tRG:Z:1655_C10\n"
                )
                read_count += 2

        subprocess.run([samtools, "view", "-bS", "-o", str(raw_bam), str(sam_path)], check=True)
        subprocess.run([samtools, "sort", "-o", str(out_bam), str(raw_bam)], check=True)
        subprocess.run([samtools, "index", str(out_bam)], check=True)

    return read_count


def write_gc_bedgraph(out_path: Path, chrom: str, seq: str, window: int = 500) -> int:
    """Compute genuine GC fraction in 500 bp windows across COLI-K12 and write BedGraph."""
    lines = [
        'track type=bedGraph name="E. coli GC Content" description="500 bp sliding-window GC content computed from ECOLI.gbk (COLI-K12)" color=86,180,233'
    ]
    count = 0
    for start0 in range(0, len(seq), window):
        end0 = min(len(seq), start0 + window)
        chunk = seq[start0:end0]
        if not chunk:
            continue
        gc = (chunk.count("G") + chunk.count("C")) / len(chunk)
        lines.append(f"{chrom}\t{start0}\t{end0}\t{gc:.4f}")
        count += 1
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return count


def write_sample_gff3(out_path: Path, chrom: str, genome_len: int, genes: List[GeneFeature]) -> int:
    """Export a clean GFF3 annotation file for all genes in ECOLI.gbk (COLI-K12)."""
    lines = [
        "##gff-version 3",
        f"##sequence-region {chrom} 1 {genome_len}",
        "# Generated from ECOLI.gbk (COLI-K12) by scripts/generate-benchmark-datasets.py",
    ]
    for g in genes:
        strand = "+" if g.strand == 1 else "-"
        prod = g.product.replace(";", ",").replace("=", " ")
        attrs = f"ID={g.locus_tag};Name={g.name};gene={g.name};product={prod}"
        lines.append(f"{chrom}\tPathwayTools\tgene\t{g.start}\t{g.end}\t.\t{strand}\t.\t{attrs}")
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return len(genes)


def write_readme(out_path: Path, summary: Dict[str, str]) -> None:
    """Write test_data/README.md (also used by the benchmark markdown viewer test)."""
    content = f"""# CodeXomics Benchmark Test Dataset (`test_data/`)

This directory contains the default benchmark dataset used by CodeXomics's
`AutomaticSimpleSuite`, `AutomaticComplexSuite`, and CLI benchmark runners.

All companion tracks and alignments are anchored to the reference genome
`ECOLI.gbk` (*Escherichia coli* K-12 substr. MG1655, `LOCUS COLI-K12`,
`4,641,652 bp`, circular) so every track renders real genomic signal when
loaded alongside `ECOLI.gbk`.

## Dataset Inventory

| File | Format | Description |
| :--- | :--- | :--- |
| `ECOLI.gbk` | GenBank | Full *E. coli* K-12 MG1655 reference genome (`COLI-K12`, 4,641,652 bp, 4,689 genes). |
| `benchmark-circle.gbk` | GenBank | Minimal 60 bp synthetic circular fixture for multi-tab workspace tests. |
| `1655_C10.sorted.bam` (+ `.bai`) | BAM / BAI | {summary['bam']} |
| `1655_C10.mutations.vcf` | VCF v4.2 | {summary['vcf']} |
| `CHOPCHOP-Design.bed` | BED9 | {summary['bed']} |
| `OperonSet.tsv` | RegulonDB TSV | {summary['operon']} |
| `sample.wig` | WIG (`fixedStep`) | {summary['sample.wig']} |
| `chipseq_test.wig` | WIG (`fixedStep`) | {summary['chipseq_test.wig']} |
| `another_sample.wig` | WIG (`fixedStep`) | {summary['another_sample.wig']} |
| `variable_sample.wig` | WIG (`variableStep`) | {summary['variable_sample.wig']} |
| `duplicate_name.wig` | WIG (`variableStep`) | {summary['duplicate_name.wig']} |
| `methylation_test.wig` | WIG (`variableStep`) | {summary['methylation_test.wig']} |
| `ecoli_gc_coverage.bedgraph` | BedGraph | {summary['bedgraph']} |
| `ecoli_genes.gff3` | GFF3 | {summary['gff3']} |

## Regenerating the Dataset

All simulated tracks, variants, alignments, CRISPR targets, and operons are
deterministically generated from `ECOLI.gbk` using:

```bash
npm run benchmark-data:generate
```

or directly:

```bash
python3 scripts/generate-benchmark-datasets.py
```
"""
    out_path.write_text(content, encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate high-fidelity CodeXomics benchmark datasets from ECOLI.gbk")
    parser.add_argument("--output-dir", default="test_data", help="Output directory (default: test_data)")
    parser.add_argument("--seed", type=int, default=20260401, help="Deterministic PRNG seed")
    args = parser.parse_args()

    out_dir = Path(args.output_dir).resolve()
    gbk_path = out_dir / "ECOLI.gbk"
    if not gbk_path.is_file():
        print(f"ERROR: Reference genome not found at {gbk_path}", file=sys.stderr)
        return 1

    rng = random.Random(args.seed)

    print(f"Parsing reference genome: {gbk_path}")
    chrom, seq, genes = parse_ecoli_genbank(gbk_path)
    print(f"  LOCUS={chrom}, length={len(seq):,} bp, genes={len(genes):,}")

    print("Inferring RegulonDB-format operons...")
    operons = infer_operons(genes)
    write_operon_tsv(out_dir / "OperonSet.tsv", operons)
    print(f"  Wrote OperonSet.tsv ({len(operons):,} operons)")

    print("Generating genome-wide WIG tracks...")
    wig_stats = generate_wigs(out_dir, chrom, seq, genes, operons, rng)
    for fname, cnt in wig_stats.items():
        print(f"  Wrote {fname} ({cnt:,} data points)")

    print("Scanning real SpCas9 sgRNA targets for CHOPCHOP-Design.bed...")
    bed_count = write_chopchop_bed(out_dir / "CHOPCHOP-Design.bed", chrom, seq, genes, rng)
    print(f"  Wrote CHOPCHOP-Design.bed ({bed_count:,} sgRNA targets)")

    print("Generating reference-anchored VCF variants...")
    variants = generate_vcf_variants(chrom, seq, genes, rng)
    write_vcf(out_dir / "1655_C10.mutations.vcf", chrom, len(seq), variants)
    print(f"  Wrote 1655_C10.mutations.vcf ({len(variants):,} variants)")

    print("Generating coordinate-sorted indexed BAM (1655_C10.sorted.bam + .bai)...")
    read_count = generate_bam(out_dir / "1655_C10.sorted.bam", chrom, seq, variants, rng)
    print(f"  Wrote 1655_C10.sorted.bam ({read_count:,} paired-end reads + .bai index)")

    print("Computing genome-wide GC BedGraph and GFF3 annotations...")
    bg_count = write_gc_bedgraph(out_dir / "ecoli_gc_coverage.bedgraph", chrom, seq)
    gff_count = write_sample_gff3(out_dir / "ecoli_genes.gff3", chrom, len(seq), genes)
    print(f"  Wrote ecoli_gc_coverage.bedgraph ({bg_count:,} windows) and ecoli_genes.gff3 ({gff_count:,} genes)")

    summary = {
        "bam": f"Coordinate-sorted paired-end 150 bp Illumina reads ({read_count:,} reads) on `COLI-K12` supporting VCF variants and benchmark loci.",
        "vcf": f"{len(variants):,} reference-anchored SNPs & small INDELs on `COLI-K12` with `DP`/`AF`/`MQ`/`EFF` and sample genotypes.",
        "bed": f"{bed_count:,} real SpCas9 (`20nt + NGG`) sgRNA targets scanned from `ECOLI.gbk` around `lysC`, `lacZ`, `thrABC`, and genome-wide genes.",
        "operon": f"{len(operons):,} RegulonDB-format operons inferred from `ECOLI.gbk` gene coordinates.",
        "sample.wig": f"Genome-wide simulated RNAP ChIP-seq signal ({wig_stats['sample.wig']:,} bins, 250 bp step).",
        "chipseq_test.wig": f"Genome-wide simulated promoter ChIP-seq peaks ({wig_stats['chipseq_test.wig']:,} bins, 250 bp step).",
        "another_sample.wig": f"Genome-wide simulated RNA-seq expression ({wig_stats['another_sample.wig']:,} bins, 250 bp step).",
        "variable_sample.wig": f"Genome-wide regulatory accessibility peaks ({wig_stats['variable_sample.wig']:,} points, 50 bp span).",
        "duplicate_name.wig": f"Replicate ChIP-seq peaks sharing track name `Sample ChIP-seq` ({wig_stats['duplicate_name.wig']:,} points).",
        "methylation_test.wig": f"Simulated Dam methylation beta-values at all {wig_stats['methylation_test.wig']:,} real `GATC` sites in `ECOLI.gbk`.",
        "bedgraph": f"Genuine 500 bp sliding-window GC fraction across `COLI-K12` ({bg_count:,} windows).",
        "gff3": f"Full gene annotation GFF3 exported from `ECOLI.gbk` ({gff_count:,} genes).",
    }
    write_readme(out_dir / "README.md", summary)
    print("  Wrote test_data/README.md")
    print("Done.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
