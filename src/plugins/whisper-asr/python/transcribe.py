#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Transcreve áudio com faster-whisper e imprime legendas ASS/TTML em JSON."""

import json
import os
import subprocess
import sys
import zlib

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

if sys.platform == "win32":
    try:
        import site

        for site_path in site.getsitepackages() + [site.getusersitepackages()]:
            nvidia_dir = os.path.join(site_path, "nvidia")
            if not os.path.isdir(nvidia_dir):
                continue
            for root, _, files in os.walk(nvidia_dir):
                if any(name.endswith(".dll") for name in files):
                    os.add_dll_directory(root)
                    os.environ["PATH"] = root + ";" + os.environ.get("PATH", "")
    except (OSError, AttributeError):
        pass


def seconds_to_ass_time(total_seconds):
    total_seconds = max(0, total_seconds)
    hours = int(total_seconds // 3600)
    minutes = int((total_seconds % 3600) // 60)
    seconds = int(total_seconds % 60)
    centiseconds = int((total_seconds % 1) * 100)
    return f"{hours}:{minutes:02d}:{seconds:02d}.{centiseconds:02d}"


def format_ass_file(segments):
    lines = [
        "[Script Info]",
        "Title: Legendas geradas por Whisper",
        "ScriptType: v4.00+",
        "WrapStyle: 0",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        "Style: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    for segment in segments:
        start = seconds_to_ass_time(segment["start"])
        end = seconds_to_ass_time(segment["end"])
        lines.append(f"Dialogue: 0,{start},{end},Default,,0,0,0,,{segment['text']}")
    return "\n".join(lines)


def get_media_duration(file_path):
    try:
        result = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", file_path],
            check=True,
            capture_output=True,
            text=True,
        )
        return float(json.loads(result.stdout)["format"]["duration"])
    except (OSError, subprocess.SubprocessError, KeyError, ValueError) as error:
        print(f"[AVISO] ffprobe não conseguiu ler a duração: {error}", file=sys.stderr)

    try:
        import av

        with av.open(file_path) as container:
            if container.duration:
                return float(container.duration) / float(av.time_base)
            for stream in container.streams:
                if stream.duration and stream.time_base:
                    return float(stream.duration * stream.time_base)
    except (ImportError, OSError, ValueError) as error:
        print(f"[AVISO] PyAV não conseguiu ler a duração: {error}", file=sys.stderr)
    return 0.0


MAX_COMPRESSION_RATIO = 2.4
LOOP_CLIP_PADDING_SECONDS = 0.3


def compression_ratio(text):
    encoded = text.encode("utf-8")
    return len(encoded) / len(zlib.compress(encoded)) if encoded else 0.0


def replace_repetitive_segments(segments, retranscribe):
    """Refaz só os trechos em que o Whisper repetiu texto em loop."""
    result = []
    for index, segment in enumerate(segments):
        if compression_ratio(segment["text"]) <= MAX_COMPRESSION_RATIO:
            result.append(segment)
            continue

        previous_end = segments[index - 1]["end"] if index > 0 else 0.0
        next_start = segments[index + 1]["start"] if index + 1 < len(segments) else float("inf")
        begin = max(previous_end, segment["start"] - LOOP_CLIP_PADDING_SECONDS)
        end = min(next_start, segment["end"] + LOOP_CLIP_PADDING_SECONDS)
        replacements = [
            item for item in retranscribe(begin, end)
            if compression_ratio(item["text"]) <= MAX_COMPRESSION_RATIO
        ]
        print(
            f"[Whisper] Trecho repetitivo refeito ({begin}s -> {end}s): "
            f"{len(replacements)} segmento(s).",
            file=sys.stderr,
            flush=True,
        )
        result.extend(replacements)
    return result


MIN_SEGMENT_SECONDS = 1.2


def _speech_segment(segment):
    """Usa os limites do próprio segmento (já alinhados pelo VAD).

    Encolher para o primeiro/último timestamp de palavra corta o fim da fala e faz a legenda sumir
    antes da hora; aqui as palavras só podem estender o segmento, nunca encurtá-lo.
    """
    start = segment.start
    end = segment.end
    if getattr(segment, "words", None):
        end = max(end, segment.words[-1].end)
    text = segment.text.strip()
    if not text:
        return None
    return {"start": round(start, 2), "end": round(end, 2), "text": text, "type": "speech"}


def normalize_timings(segments):
    """Ordena, impede sobreposição e dá um tempo mínimo de leitura a cada fala.

    Duas legendas sobrepostas são desenhadas uma por cima da outra na mesma região, então o fim de
    cada uma nunca passa do início da seguinte.
    """
    ordered = sorted(segments, key=lambda item: (item["start"], item["end"]))
    for index, segment in enumerate(ordered):
        end = max(segment["end"], segment["start"] + MIN_SEGMENT_SECONDS)
        next_start = ordered[index + 1]["start"] if index + 1 < len(ordered) else None
        if next_start is not None and next_start > segment["start"]:
            end = min(end, next_start)
        segment["end"] = round(max(end, segment["start"] + 0.2), 2)
    return ordered


def run_whisper_asr(audio_path, model_size="small"):
    from faster_whisper import WhisperModel

    total_duration = get_media_duration(audio_path)
    device = os.environ.get("WHISPER_DEVICE", "cpu")
    compute_type = "float16" if device == "cuda" else "int8"
    print(
        f"[Whisper] faster-whisper ({model_size}, {device.upper()}, {compute_type})",
        file=sys.stderr,
        flush=True,
    )
    model = WhisperModel(model_size, device=device, compute_type=compute_type)
    segments, info = model.transcribe(
        audio_path,
        language="pt",
        beam_size=5,
        best_of=5,
        temperature=0.0,
        condition_on_previous_text=False,
        no_speech_threshold=0.6,
        compression_ratio_threshold=MAX_COMPRESSION_RATIO,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 400},
        word_timestamps=True,
    )
    if getattr(info, "duration", None):
        total_duration = float(info.duration)

    speech = []
    for item in segments:
        segment = _speech_segment(item)
        if not segment:
            continue
        if total_duration > 0:
            fraction = min(1.0, max(0.0, segment["end"] / total_duration))
            percent = int(15 + fraction * 50)
            print(
                f"[{percent}%] [Whisper] [{segment['start']}s -> {segment['end']}s / "
                f"{round(total_duration, 1)}s] {segment['text']}",
                file=sys.stderr,
                flush=True,
            )
        speech.append(segment)

    def retranscribe_without_repetition(begin, end):
        clip_end = min(end, total_duration) if total_duration > 0 else end
        retry_segments, _ = model.transcribe(
            audio_path,
            language="pt",
            beam_size=5,
            best_of=5,
            temperature=0.0,
            condition_on_previous_text=False,
            no_speech_threshold=0.6,
            repetition_penalty=1.15,
            no_repeat_ngram_size=3,
            vad_filter=False,
            clip_timestamps=[begin, clip_end],
            word_timestamps=True,
        )
        return [item for item in map(_speech_segment, retry_segments) if item]

    try:
        speech = replace_repetitive_segments(speech, retranscribe_without_repetition)
    except Exception as error:
        print(f"[AVISO] Não foi possível refazer um trecho repetitivo: {error}", file=sys.stderr)
    # A retranscrição por trecho pode devolver segmentos fora de ordem; normaliza no fim.
    return normalize_timings(speech)


def main():
    if len(sys.argv) < 2:
        raise SystemExit("Uso: python transcribe.py <caminho_do_video> [modelo]")

    video_path = sys.argv[1]
    model_size = sys.argv[2] if len(sys.argv) > 2 else "small"
    if not os.path.isfile(video_path):
        raise SystemExit(f"Arquivo de vídeo/áudio não encontrado: {video_path}")

    segments = run_whisper_asr(video_path, model_size)
    payload = {
        "success": True,
        "segmentCount": len(segments),
        "ass": format_ass_file(segments),
        "segments": segments,
    }
    print(json.dumps(payload, ensure_ascii=False))


if __name__ == "__main__":
    main()
