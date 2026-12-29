#!/bin/sh
# Downloads the public text the intent model is trained and tested on, about 0.9 GB.
#   bench/intent/download.sh <folder>
# Licences: MASSIVE 1.1, HWU64, AMI and SODA are CC BY 4.0, CLINC150 is CC BY 3.0, SNIPS is CC0,
# OpenAssistant is Apache 2.0, Tatoeba is CC BY 2.0 FR, TaPaCo is CC BY 2.0.
# CHiME-6 (CC BY-SA 4.0) is for testing only.
set -e
mkdir -p "$1" && cd "$1"
mkdir -p massive ami clinc hwu snips soda oasst tatoeba tapaco chime6
hf=https://huggingface.co/datasets
get() { curl -fsSL -o "$2" "$1"; }
get https://amazon-massive-nlu-dataset.s3.amazonaws.com/amazon-massive-dataset-1.1.tar.gz massive.tar.gz &
get https://groups.inf.ed.ac.uk/ami/AMICorpusAnnotations/ami_public_manual_1.6.2.zip ami.zip &
get https://raw.githubusercontent.com/clinc/oos-eval/master/data/data_full.json clinc/data_full.json &
get https://raw.githubusercontent.com/xliuhw/NLU-Evaluation-Data/master/AnnotatedData/NLU-Data-Home-Domain-Annotated-All.csv hwu/all.csv &
get $hf/benayas/snips/resolve/main/data/train-00000-of-00001.parquet snips/train.parquet &
get $hf/allenai/soda/resolve/main/valid.parquet soda/valid.parquet &
get $hf/allenai/soda/resolve/main/test.parquet soda/test.parquet &
get $hf/OpenAssistant/oasst1/resolve/main/2023-04-12_oasst_ready.messages.jsonl.gz oasst/ready.jsonl.gz &
get $hf/community-datasets/tapaco/resolve/main/en/train-00000-of-00001.parquet tapaco/en.parquet &
get https://www.openslr.org/resources/150/CHiME6_transcriptions.tar.gz chime6.tar.gz &
for l in eng nld fra deu spa; do
	get https://downloads.tatoeba.org/exports/per_language/$l/${l}_sentences.tsv.bz2 tatoeba/$l.tsv.bz2 &
done
wait
tar xzf massive.tar.gz -C massive --wildcards '*en-US.jsonl'
unzip -qo ami.zip 'words/*' 'segments/*' -d ami
tar xzf chime6.tar.gz -C chime6
bunzip2 -f tatoeba/*.bz2
rm massive.tar.gz ami.zip chime6.tar.gz
