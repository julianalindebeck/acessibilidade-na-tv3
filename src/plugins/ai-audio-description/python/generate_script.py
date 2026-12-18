"""Gera um roteiro de audiodescrição com Whisper local e Ollama.

stdout: um evento JSON por linha, publicado assim que fica pronto:
  {"event": "cue", "start": 12.4, "end": 15.1, "text": "..."}
  {"event": "done", "warnings": [{"stage", "start", "end", "error"}]}
stderr: logs e progresso no formato "[NN%] mensagem".

O player consome as cues uma a uma para sintetizar e liberar a audiodescrição em partes, sem
esperar o roteiro inteiro.
"""

from __future__ import annotations

import argparse
import functools
import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from aiad_engine import ad  # noqa: E402
from local_asr import SubtitleSpeech, WhisperSpeech  # noqa: E402

LANGUAGE_NAMES = {
    "pt-BR": "Brazilian Portuguese",
    "pt-PT": "European Portuguese",
    "en-US": "English",
    "es": "Spanish",
}

STAGE_LABELS = {
    "preparing": (8, "Transcrevendo falas para localizar as pausas..."),
    "transcribing": (30, "Detectando cortes de cena..."),
    "detecting_shots": (40, "Descrevendo as pausas com o modelo de visão..."),
    "writing_vtt": (98, "Finalizando roteiro..."),
}


def _progress(stage: str, current: int, total: int) -> None:
    if stage == "describing" and total:
        pct = 40 + int(55 * current / total)
        print(f"[{pct}%] Descrevendo pausa {current}/{total}", file=sys.stderr, flush=True)
    elif stage in STAGE_LABELS:
        pct, message = STAGE_LABELS[stage]
        print(f"[{pct}%] {message}", file=sys.stderr, flush=True)


EXIT_MODEL_UNAVAILABLE = 10
STATS = {"failures": 0, "skips": 0, "last_error": ""}


def _check_model(client, base_url: str, model: str) -> None:
    """Falha em segundos se o servidor não responde ou o modelo não existe,
    em vez de esperar os retries de cada pausa."""
    import openai

    try:
        # 60 s: logo após reiniciar, o Ollama leva ~45 s detectando a GPU antes de responder.
        # Servidor desligado continua falhando na hora (conexão recusada).
        models = client.with_options(timeout=60.0, max_retries=0).models.list()
    except (openai.APIConnectionError, openai.APITimeoutError) as exc:
        raise ad.ADError(
            f"Não foi possível conectar ao modelo de visão em {base_url} ({exc}). "
            "Se o provedor é 'local', o Ollama/vLLM está rodando?",
            EXIT_MODEL_UNAVAILABLE,
        ) from exc
    except openai.AuthenticationError as exc:
        raise ad.ADError(f"Chave da API recusada por {base_url}.", EXIT_MODEL_UNAVAILABLE) from exc
    except Exception:
        return  # alguns provedores não implementam /models; segue sem checar
    available = [item.id for item in models.data]
    if available and model not in available:
        raise ad.ADError(
            f"O modelo '{model}' não está disponível em {base_url}. "
            f"Disponíveis: {', '.join(available[:8])}"
            + (" ..." if len(available) > 8 else "")
            + ". No Ollama, baixe com: ollama pull " + model,
            EXIT_MODEL_UNAVAILABLE,
        )


def _log_model_calls() -> None:
    """Registra erros e pausas ignoradas pelo modelo."""
    original = ad.openai_transport.generate_description

    def logged(client, model, system_prompt, text_prompt, frame_paths):
        try:
            text = original(client, model, system_prompt, text_prompt, frame_paths)
        except Exception as exc:
            STATS["failures"] += 1
            STATS["last_error"] = str(exc)[:300]
            print(f"[AVISO] Modelo falhou ({len(frame_paths)} frames): {exc}", file=sys.stderr, flush=True)
            raise
        if not text:
            STATS["skips"] += 1
            print("[Modelo] SKIP (nada a descrever nesta pausa)", file=sys.stderr, flush=True)
        return text

    ad.openai_transport.generate_description = logged


def _explain_no_descriptions() -> str:
    detail = f"{STATS['skips']} pausa(s) pulada(s) pelo modelo (SKIP), {STATS['failures']} falha(s)"
    if STATS["last_error"]:
        detail += f". Último erro: {STATS['last_error']}"
    return f"Nenhuma descrição foi gerada: {detail}."


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video", required=True)
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--language", default="pt-BR")
    parser.add_argument("--whisper-model", default="base")
    parser.add_argument("--segments-json", help="legenda existente (pula o Whisper)")
    parser.add_argument("--max-frames", type=int, default=1)
    parser.add_argument("--max-segments", type=int, default=10, help="teto de descrições no vídeo")
    parser.add_argument("--max-output-tokens", type=int, default=80)
    parser.add_argument("--temperature", type=float, help="temperatura do modelo (padrão: a do servidor)")
    return parser


def _emit(**payload) -> None:
    print(json.dumps(payload, ensure_ascii=False), flush=True)


def _largest_gaps(gaps: list, limit: int) -> list:
    """Mantém só as maiores pausas, em ordem de tempo.

    Cada pausa custa uma chamada ao modelo de visão; as maiores comportam as descrições mais úteis
    e o teto deixa o tempo total previsível.
    """
    if limit <= 0 or len(gaps) <= limit:
        return gaps
    selected = sorted(gaps, key=lambda gap: gap.duration, reverse=True)[:limit]
    return sorted(selected, key=lambda gap: gap.start)


def _simplify_engine(max_segments: int, max_output_tokens: int) -> None:
    """Corta o que o engine faz de mais caro para rodar em CPU.

    A detecção de cortes decodifica o vídeo inteiro e só serve para dividir pausas e montar frames
    de "catch-up"; sem ela, as duas coisas viram no-op e sobra uma chamada por pausa.
    """
    ad.ffmpeg.detect_shots = lambda *_args, **_kwargs: []
    ad.openai_transport.MAX_OUTPUT_TOKENS = max_output_tokens

    original_find_gaps = ad.find_gaps
    ad.find_gaps = lambda *args, **kwargs: _largest_gaps(
        original_find_gaps(*args, **kwargs), max_segments
    )


def main() -> int:
    args = _parser().parse_args()
    from openai import OpenAI

    language = LANGUAGE_NAMES.get(args.language, args.language)
    # O prompt do upstream foi calibrado para GPT-5; modelos abertos (Qwen, Gemma)
    # tratam o diálogo como suficiente e respondem SKIP em quase toda pausa.
    ad.SYSTEM_PROMPT += (
        f"\nWrite the narration in {language}."
        "\nDialogue never replaces visual description: answer SKIP only when the "
        "frames show nothing new since the previous description."
    )
    # Mantém as descrições curtas o suficiente para a síntese local de voz.
    ad.WORDS_PER_SECOND = float(os.environ.get("AIAD_WORDS_PER_SECOND") or 3.2)
    ad.MIN_GAP = float(os.environ.get("AIAD_MIN_GAP") or 1.2)
    ad.MAX_GAP_FRAMES = max(1, args.max_frames)
    ad.MAX_CATCHUP_FRAMES = max(ad.MIN_CATCHUP_FRAMES, args.max_frames)
    _simplify_engine(args.max_segments, args.max_output_tokens)
    _log_model_calls()

    speech = (
        SubtitleSpeech(args.segments_json)
        if args.segments_json
        else WhisperSpeech(args.whisper_model, args.language.split("-")[0])
    )
    # Uma pausa que demora mais de 60 s não vai caber na demo; melhor falhar essa e seguir para a
    # próxima do que gastar minutos em retries.
    client = OpenAI(
        base_url=args.base_url,
        api_key="ollama",
        timeout=60.0,
        max_retries=1,
    )
    if args.temperature is not None:
        # O engine não define temperatura (o upstream usa GPT-5, que só aceita a padrão);
        # modelos abertos no Ollama usam ~0,8 por padrão e oscilam entre execuções.
        client.chat.completions.create = functools.partial(
            client.chat.completions.create, temperature=args.temperature
        )
    print(f"[2%] Modelo de visão: {args.model} em {args.base_url}", file=sys.stderr, flush=True)
    _check_model(client, args.base_url, args.model)

    def publish(description) -> None:
        _emit(
            event="cue",
            start=round(description.gap.start, 2),
            end=round(description.gap.end, 2),
            text=description.text,
        )

    with tempfile.TemporaryDirectory(prefix="aiad_") as workspace:
        try:
            result = ad.generate_ad(
                args.video,
                Path(workspace) / "roteiro.vtt",
                speech=speech,
                openai_client=client,
                model=args.model,
                workspace=workspace,
                progress=_progress,
                on_description=publish,
            )
        except ad.ADError as exc:
            if exc.code == ad.EXIT_NO_GAPS and (STATS["failures"] or STATS["skips"]):
                raise ad.ADError(_explain_no_descriptions(), exc.code) from exc
            raise

    _emit(
        event="done",
        warnings=[
            {"stage": w.stage, "start": w.start, "end": w.end, "error": w.error}
            for w in result.warnings
        ],
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except ad.ADError as exc:
        print(f"[ERRO] {exc}", file=sys.stderr, flush=True)
        raise SystemExit(exc.code)
