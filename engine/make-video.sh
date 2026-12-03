#!/usr/bin/env bash
# IoT Video Studio — Automated 60fps Video Composition Pipeline
# Usage: ./make-video.sh <styleId> [--skip-record]
set -euo pipefail

ENGINE_DIR="$(cd "$(dirname "$0")" && pwd)"
DATA_DIR="${DATA_DIR:-$(cd "$ENGINE_DIR/../data" && pwd)}"
STYLE="${1:-style1}"
SKIP_RECORD="${2:-}"
WORK="$DATA_DIR/work/$STYLE"
CLIPS="$DATA_DIR/clips/$STYLE"
OUT_DIR="$DATA_DIR/output"
mkdir -p "$WORK" "$CLIPS" "$OUT_DIR"

if [ "$SKIP_RECORD" = "--skip-record" ] && [ -f "$WORK/demo.mp4" ]; then
  echo "=== [1/4] Fast Mode: Reusing existing 60fps 3D recording ($WORK/demo.mp4) ==="
else
  echo "=== [1/4] Recording 3D Demo via Playwright ($STYLE) ==="
  node "$ENGINE_DIR/record-demo.mjs" "$STYLE" "$WORK"
fi

echo "=== [2/4] Generating Voiceover & Subtitles (Edge-TTS) ==="
VOICE="$(node -e "const c=require('$DATA_DIR/scripts.json'); console.log(c.styles['$STYLE']?.voice || '')")"
RATE="$(node -e "const c=require('$DATA_DIR/scripts.json'); console.log(c.styles['$STYLE']?.rate || '+0%')")"
TEXT="$(node -e "const c=require('$DATA_DIR/scripts.json'); console.log(c.styles['$STYLE']?.narration || '')")"
BGM_CHOICE="$(node -e "const c=require('$DATA_DIR/scripts.json'); console.log(c.styles['$STYLE']?.bgm || '')")"

HAS_VOICE=0
rm -f "$WORK/voice.mp3" "$WORK/subtitles.srt"
if [ -n "$TEXT" ] && [ -n "$VOICE" ]; then
  if command -v edge-tts >/dev/null 2>&1; then
    edge-tts --voice "$VOICE" --rate="$RATE" --text "$TEXT" \
      --write-media "$WORK/voice.mp3" \
      --write-subtitles "$WORK/subtitles.srt"
    HAS_VOICE=1
  else
    echo "WARN: edge-tts not installed. Skipping voiceover."
  fi
fi

echo "=== [3/4] Normalizing & Concatenating Clips (1080x1920 @ 60fps) ==="
NORM_LIST="$WORK/concat.txt"
: > "$NORM_LIST"
IDX=0

normalize_clip() {
  local src="$1"
  local dur="${2:-}"
  local spd="${3:-1.0}"
  local ss="${4:-0}"
  local dst="$WORK/seg_${IDX}.mp4"
  local vf="setpts=${spd}*PTS,scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=60,format=yuv420p"
  if [ -n "$dur" ]; then
    ffmpeg -y -ss "$ss" -i "$src" -t "$dur" -vf "$vf" -an -c:v libx264 -preset fast -crf 19 "$dst" >/dev/null 2>&1
  else
    ffmpeg -y -ss "$ss" -i "$src" -vf "$vf" -an -c:v libx264 -preset fast -crf 19 "$dst" >/dev/null 2>&1
  fi
  echo "file '$dst'" >> "$NORM_LIST"
  IDX=$((IDX + 1))
}

TRIM_START="0"
[ -f "$WORK/trim_start.txt" ] && TRIM_START="$(cat "$WORK/trim_start.txt")"
DEMO_SRC="$WORK/demo.mp4"
[ -f "$DEMO_SRC" ] || DEMO_SRC="$WORK/demo.webm"

DEMO_DUR="20.0"
[ "$STYLE" = "style4" ] && DEMO_DUR="22.0"
[ -f "$CLIPS/01_hook.mp4" ] && normalize_clip "$CLIPS/01_hook.mp4" "4.5" "1.0" "0"
[ -f "$CLIPS/02_transition.mp4" ] && normalize_clip "$CLIPS/02_transition.mp4" "5.5" "1.0" "0"
[ -f "$DEMO_SRC" ] && normalize_clip "$DEMO_SRC" "$DEMO_DUR" "1.0" "$TRIM_START"
[ -f "$CLIPS/04_outro.mp4" ] && normalize_clip "$CLIPS/04_outro.mp4" "6.0" "1.0" "0"

ffmpeg -y -f concat -safe 0 -i "$NORM_LIST" -c copy "$WORK/video_only.mp4" >/dev/null 2>&1

echo "=== [4/4] Compositing Audio, Subtitles & Exporting Final MP4 ==="
FINAL="$OUT_DIR/${STYLE}_9x16.mp4"
SUB_FILTER=""
if [ "$HAS_VOICE" -eq 1 ] && [ -f "$WORK/subtitles.srt" ]; then
  python3 - "$WORK/subtitles.srt" <<'PY'
import sys, re
p = sys.argv[1]
txt = open(p, encoding='utf-8').read()
def parse_ts(s):
    h, m, rest = s.split(':')
    sec, ms = rest.split(',')
    return int(h)*3600 + int(m)*60 + int(sec) + int(ms)/1000.0
def fmt_ts(t):
    ms = int(round(t * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"
blocks = re.split(r'\n\s*\n', txt.strip())
cues, idx = [], 1
for b in blocks:
    lines = b.splitlines()
    if len(lines) < 3 or '-->' not in lines[1]: continue
    t0, t1 = [parse_ts(x.strip()) for x in lines[1].split('-->')]
    full = ''.join(lines[2:]).strip()
    parts = [x.strip() for x in re.split(r'[，。；！？、]+', full) if x.strip()]
    if not parts: continue
    total = sum(len(x) for x in parts)
    cur = t0
    for part in parts:
        dur = (t1 - t0) * (len(part) / max(total, 1))
        nxt = min(t1, cur + dur)
        wrapped = '\n'.join(part[i:i+14] for i in range(0, len(part), 14))
        cues.append(f"{idx}\n{fmt_ts(cur)} --> {fmt_ts(nxt)}\n{wrapped}")
        cur = nxt; idx += 1
open(p, 'w', encoding='utf-8').write('\n\n'.join(cues) + '\n')
PY
  SUB_FILTER="subtitles=$WORK/subtitles.srt:force_style='FontName=Noto Sans CJK SC,FontSize=12,PrimaryColour=&H00F4F0E8,OutlineColour=&H000A0E1A,Outline=1.6,Shadow=0,Alignment=2,MarginL=26,MarginR=26,MarginV=20'"
fi

BGM_SRC=""
if [ "$BGM_CHOICE" = "none" ]; then
  BGM_SRC=""
elif [ -n "$BGM_CHOICE" ] && [ -f "$DATA_DIR/bgm/$BGM_CHOICE" ]; then
  BGM_SRC="$DATA_DIR/bgm/$BGM_CHOICE"
elif [ -f "$CLIPS/bgm.mp3" ]; then
  BGM_SRC="$CLIPS/bgm.mp3"
elif [ "$STYLE" = "style4" ] && [ -f "$DATA_DIR/bgm/gymnopedie_no1.mp3" ]; then
  BGM_SRC="$DATA_DIR/bgm/gymnopedie_no1.mp3"
fi

if [ "$HAS_VOICE" -eq 1 ] && [ -n "$BGM_SRC" ]; then
  ffmpeg -y -i "$WORK/video_only.mp4" -i "$WORK/voice.mp3" -stream_loop -1 -i "$BGM_SRC" \
    -filter_complex "[0:v]${SUB_FILTER:-null}[v];[2:a]volume=0.14[bgm];[1:a][bgm]amix=inputs=2:duration=first:dropout_transition=2[a]" \
    -map "[v]" -map "[a]" -c:v libx264 -preset fast -crf 20 -c:a aac -b:a 192k -shortest "$FINAL"
elif [ "$HAS_VOICE" -eq 1 ]; then
  ffmpeg -y -i "$WORK/video_only.mp4" -i "$WORK/voice.mp3" \
    -vf "${SUB_FILTER:-null}" -map 0:v -map 1:a \
    -c:v libx264 -preset fast -crf 20 -c:a aac -b:a 192k -shortest "$FINAL"
elif [ -n "$BGM_SRC" ]; then
  ffmpeg -y -i "$WORK/video_only.mp4" -stream_loop -1 -i "$BGM_SRC" \
    -map 0:v -map 1:a -af "volume=0.45,afade=t=in:st=0:d=1.5" \
    -c:v copy -c:a aac -b:a 192k -shortest "$FINAL"
else
  cp "$WORK/video_only.mp4" "$FINAL"
fi

echo "Done! Final video saved to: $FINAL"
