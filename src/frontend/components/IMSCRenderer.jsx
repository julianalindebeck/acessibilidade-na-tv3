
import { useEffect, useMemo, useRef } from "react";
import imsc from "imsc/dist/imsc.all.min.js";

const STYLE_ATTRIBUTES = {
  fontFamily: "fontFamily",
  color: "color",
  backgroundColor: "backgroundColor",
  fontWeight: "fontWeight",
  fontSize: "fontSize",
  textAlign: "textAlign",
  lineHeight: "lineHeight",
  letterSpacing: "letterSpacing",
  fontStyle: "fontStyle",
  textDecoration: "textDecoration",
  textOutline: "textOutline",
  textShadow: "textShadow",
};

const REGION_ATTRIBUTES = {
  origin: "origin",
  extent: "extent",
  displayAlign: "displayAlign",
  textAlign: "textAlign",
  writingMode: "writingMode",
  overflow: "overflow",
};

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toXmlId(value) {
  return String(value).replace(/[^a-zA-Z0-9_.-]/g, "_") || "style";
}

function secondsToTtmlTime(seconds) {
  const milliseconds = Math.round(seconds * 1000);
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
  const wholeSeconds = Math.floor((milliseconds % 60_000) / 1000);
  const fractionalMilliseconds = milliseconds % 1000;

  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(wholeSeconds).padStart(2, "0")}.${String(fractionalMilliseconds).padStart(3, "0")}`;
}

function captionDataToTtml(captionData) {
  const styles = Object.entries(captionData.styles || {});
  const regions = Object.entries(captionData.regions || {});
  const styleIds = new Map(styles.map(([key, style]) => [key, toXmlId(style.id || key)]));
  const regionIds = new Map(regions.map(([key, region]) => [key, toXmlId(region.id || key)]));
  const styleAttributes = (style) =>
    Object.entries(STYLE_ATTRIBUTES)
      .filter(([key]) => style[key] !== undefined && style[key] !== null)
      .map(([key, attribute]) => ` tts:${attribute}="${escapeXml(style[key])}"`)
      .join("");
  const regionAttributes = (region) =>
    Object.entries(REGION_ATTRIBUTES)
      .filter(([key]) => region[key] !== undefined && region[key] !== null)
      .map(([key, attribute]) => ` tts:${attribute}="${escapeXml(region[key])}"`)
      .join("");
  const styleXml = styles
    .map(
      ([key, style]) =>
        `<style xml:id="${styleIds.get(key)}"${styleAttributes(style)}/>`
    )
    .join("");
  const regionXml = regions
    .map(
      ([key, region]) =>
        `<region xml:id="${regionIds.get(key)}"${regionAttributes(region)}/>`
    )
    .join("");
  const subtitleXml = (captionData.subtitles || [])
    .filter(
      (subtitle) =>
        Number.isFinite(subtitle.begin) &&
        Number.isFinite(subtitle.end) &&
        subtitle.begin >= 0 &&
        subtitle.end > subtitle.begin
    )
    .map((subtitle) => {
      const style = captionData.styles?.[subtitle.style] || {};
      const styleId = styleIds.get(subtitle.style);
      const regionId = regionIds.get(subtitle.region);
      const styleAttribute = styleId ? ` style="${styleId}"` : "";
      const regionAttribute = regionId ? ` region="${regionId}"` : "";
      const backgroundColor =
        subtitle.backgroundColor || style.backgroundColor || "#000000";
      const text = String(subtitle.text || "")
        .split(/\r\n?|\n/)
        .map(escapeXml)
        .join("<br/>");

      return `<div${regionAttribute}><p begin="${secondsToTtmlTime(subtitle.begin)}" end="${secondsToTtmlTime(subtitle.end)}"${styleAttribute}><span tts:backgroundColor="${escapeXml(backgroundColor)}">${text}</span></p></div>`;
    })
    .join("");

  return `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:tts="http://www.w3.org/ns/ttml#styling" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" xml:lang="${escapeXml(captionData.metadata?.language || "pt-BR")}" ttp:timeBase="media"><head><styling>${styleXml}</styling><layout>${regionXml}</layout></head><body>${subtitleXml}</body></tt>`;
}

/**
 * Assinatura do conteúdo da legenda. Durante a geração, o player remonta o objeto a cada consulta;
 * sem comparar o conteúdo, o documento seria reinterpretado (e a legenda piscaria) a cada 1,2 s.
 */
function captionDataSignature(captionData) {
  const subtitles = captionData?.subtitles;
  if (!Array.isArray(subtitles) || subtitles.length === 0) return "empty";
  const last = subtitles[subtitles.length - 1];
  return `${subtitles.length}:${last.begin}:${last.end}:${last.text?.length ?? 0}`;
}

export default function IMSCRenderer({ captionUrl, captionData, videoRef }) {
  const subtitlesContainerRef = useRef(null);
  const ttmlDocRef = useRef(null);
  const renderedIntervalRef = useRef(null);
  const dataSignature = useMemo(
    () => (captionData ? captionDataSignature(captionData) : null),
    [captionData]
  );
  // Mantém o objeto corrente acessível sem reexecutar o efeito quando só a identidade muda.
  // Declarado antes do efeito principal para já estar atualizado quando ele rodar.
  const captionDataRef = useRef(captionData);
  useEffect(() => {
    captionDataRef.current = captionData;
  });

  useEffect(() => {
    const video = videoRef?.current;
    const container = subtitlesContainerRef.current;

    if (!video || !container) return;

    // Limpa as legendas quando não houver arquivo selecionado.
    if (!captionUrl && !dataSignature) {
      container.replaceChildren();
      ttmlDocRef.current = null;
      renderedIntervalRef.current = null;
      return;
    }

    let isMounted = true;

    /**
     * Desenha numa camada nova e só então descarta a anterior: limpar antes de renderizar deixa um
     * quadro em branco a cada atualização.
     */
    const paint = (isd) => {
      const layer = document.createElement("div");
      layer.style.cssText = "position:absolute;inset:0;";
      container.appendChild(layer);

      try {
        imsc.renderHTML(isd, layer);
      } catch (error) {
        layer.remove();
        throw error;
      }

      while (container.firstChild && container.firstChild !== layer) {
        container.removeChild(container.firstChild);
      }
    };

    // Índice do intervalo ativo: entre dois tempos significativos nada muda na tela.
    const activeInterval = (currentTime) => {
      const doc = ttmlDocRef.current;
      if (!doc) return -1;
      const times = doc.getMediaTimeEvents?.() || [];
      let index = -1;
      for (let position = 0; position < times.length; position += 1) {
        if (times[position] <= currentTime) index = position;
        else break;
      }
      return index;
    };

    const renderCaptions = (force = false) => {
      if (!isMounted || !ttmlDocRef.current) return;

      const currentTime = video.currentTime;
      const interval = activeInterval(currentTime);
      if (!force && interval === renderedIntervalRef.current) return;
      renderedIntervalRef.current = interval;

      try {
        paint(imsc.generateISD(ttmlDocRef.current, currentTime));
      } catch (error) {
        console.error("Erro ao renderizar legenda TTML:", error);
      }
    };

    // Carrega e interpreta o arquivo TTML.
    const loadCaptions = async () => {
      try {
        if (captionDataRef.current) {
          ttmlDocRef.current = imsc.fromXML(captionDataToTtml(captionDataRef.current));
          renderCaptions(true);
          return;
        }

        const response = await fetch(captionUrl);

        if (!response.ok) {
          throw new Error(
            `Não foi possível carregar a legenda: ${response.status}`
          );
        }

        const xmlString = await response.text();

        if (!isMounted) return;

        ttmlDocRef.current = imsc.fromXML(xmlString);

        renderCaptions(true);
      } catch (error) {
        console.error("Erro ao carregar arquivo TTML:", error);
      }
    };

    const handleTimeUpdate = () => renderCaptions();
    const handleSeeked = () => renderCaptions(true);

    // Atualiza as legendas durante a reprodução e navegação no vídeo.
    video.addEventListener("timeupdate", handleTimeUpdate);
    video.addEventListener("seeked", handleSeeked);

    loadCaptions();

    return () => {
      isMounted = false;

      video.removeEventListener("timeupdate", handleTimeUpdate);
      video.removeEventListener("seeked", handleSeeked);
    };
  }, [captionUrl, dataSignature, videoRef]);

  useEffect(
    () => () => {
      ttmlDocRef.current = null;
      renderedIntervalRef.current = null;
    },
    []
  );

  return (
    <div
      ref={subtitlesContainerRef}
      className="imsc-caption-container"
      aria-hidden="true"
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        zIndex: 2,
      }}
    />
  );
}
