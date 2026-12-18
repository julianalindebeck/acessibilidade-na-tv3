
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { contents } from "../data/contents";
import {
  Search,
  Menu,
  ChevronRight,
  ChevronLeft,
} from "lucide-react";
import { useBackShortcut } from "../hooks/useBackShortcut";
import { useRemoteNavigation } from "../hooks/useRemoteNavigation";
import ProfileMenu from "../components/ProfileMenu";

const channels = [
  { name: "Globo", image: "/canais/globo.png", color: "channel-globo" },
  { name: "SBT", image: "/canais/sbt.png", color: "channel-sbt" },
  { name: "RedeTV!", image: "/canais/redetv.png", color: "channel-generic" },
  { name: "TV Cultura", image: "/canais/cultura.png", color: "channel-generic" },
  { name: "TV Brasil", image: "/canais/tvbrasil.png", color: "channel-generic" },
  { name: "Record", image: "/canais/record.png", color: "channel-generic" },
  { name: "Band", image: "/canais/band.png", color: "channel-generic" },
  { name: "TV Senado", image: "/canais/tvsenado.png", color: "channel-generic" },
  { name: "Aparecida", image: "/canais/aparecida.png", color: "channel-generic" },
  { name: "Futura", image: "/canais/futura.png", color: "channel-generic" },
];

const placeholderContents = [
  { id: "tv3-placeholder-1", title: "Mais conteúdos por vir" },
  { id: "tv3-placeholder-2", title: "Mais conteúdos por vir" },
  { id: "tv3-placeholder-3", title: "Mais conteúdos por vir" },
  { id: "tv3-placeholder-4", title: "Mais conteúdos por vir" },
];

function GuideChannelRow({ channel, items }) {
  const navigate = useNavigate();
  const carouselRef = useRef(null);
  const [hasMore, setHasMore] = useState(false);
  const [hasPrevious, setHasPrevious] = useState(false);
  useEffect(() => {
    const carousel = carouselRef.current;
    if (!carousel) return;

    function updateCues() {
      setHasMore(
        carousel.scrollLeft + carousel.clientWidth < carousel.scrollWidth - 1
      );
      setHasPrevious(carousel.scrollLeft > 1);
    }

    updateCues();
    carousel.addEventListener("scroll", updateCues);
    window.addEventListener("resize", updateCues);

    return () => {
      carousel.removeEventListener("scroll", updateCues);
      window.removeEventListener("resize", updateCues);
    };
  }, []);

  function scroll(direction) {
    carouselRef.current?.scrollBy({
      left: carouselRef.current.clientWidth * 0.75 * direction,
      behavior: "smooth",
    });
  }

  return (
    <div className="guide-channel-row">
      <div className={`guide-channel ${channel.color}`}>
        <strong>
          {channel.image ? (
            <img className="channel-logo" src={channel.image} alt="" />
          ) : (
            channel.logo
          )}
        </strong>
        {!channel.image && <span>{channel.name}</span>}
      </div>

      <div className="tv3-carousel guide-content-carousel">
        <div className="guide-content-grid" ref={carouselRef}>
          {items.map((item) =>
            !item.image ? (
              <div
                key={item.id}
                className="content-card guide-content-card content-placeholder"
              >
                <span>Mais conteúdos por vir</span>
              </div>
            ) : (
              <button
                key={item.id}
                type="button"
                className="content-card guide-content-card"
                onClick={() => item.videoUrl && navigate(`/conteudo/${item.id}`)}
                aria-label={item.title}
              >
                <img className="content-image" src={item.image} alt="" />
              </button>
            )
          )}
        </div>

        {hasPrevious && (
          <button
            type="button"
            className="tv3-carousel-cue tv3-carousel-cue-previous"
            onClick={() => scroll(-1)}
            aria-label={`Ver conteúdos anteriores de ${channel.name}`}
          >
            <ChevronLeft size={27} />
          </button>
        )}

        {hasMore && (
          <button
            type="button"
            className="tv3-carousel-cue tv3-carousel-cue-next"
            onClick={() => scroll(1)}
            aria-label={`Ver mais conteúdos de ${channel.name}`}
          >
            <ChevronRight size={27} />
          </button>
        )}
      </div>
    </div>
  );
}

export default function TV3Home() {
  const navigate = useNavigate();
  const location = useLocation();
  const goBack = useCallback(() => navigate("/"), [navigate]);

  useBackShortcut(goBack);
  useRemoteNavigation();

  // Voltar do player ("1") devolve o usuário à aba de onde ele saiu.
  const [activeTab, setActiveTab] = useState(
    () => location.state?.activeTab || "Tela inicial"
  );
  const [selectedChannel, setSelectedChannel] = useState("Globo");
  const [notice, setNotice] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [hasMoreChannels, setHasMoreChannels] = useState(false);
  const [hasPreviousChannels, setHasPreviousChannels] = useState(false);
  const [hasMoreContents, setHasMoreContents] = useState(false);
  const [hasPreviousContents, setHasPreviousContents] = useState(false);
  const channelsRef = useRef(null);
  const contentsRef = useRef(null);

  const visibleContents = contents.filter((item) =>
    item.title.toLowerCase().includes(search.toLowerCase())
  );

  useEffect(() => {
    const carousel = channelsRef.current;
    if (!carousel) return;

    function updateCues() {
      setHasMoreChannels(
        carousel.scrollLeft + carousel.clientWidth < carousel.scrollWidth - 1
      );
      setHasPreviousChannels(carousel.scrollLeft > 1);
    }

    updateCues();
    carousel.addEventListener("scroll", updateCues);
    window.addEventListener("resize", updateCues);

    return () => {
      carousel.removeEventListener("scroll", updateCues);
      window.removeEventListener("resize", updateCues);
    };
  }, [activeTab]);

  useEffect(() => {
    const carousel = contentsRef.current;
    if (!carousel) return;

    function updateCues() {
      setHasMoreContents(
        carousel.scrollLeft + carousel.clientWidth < carousel.scrollWidth - 1
      );
      setHasPreviousContents(carousel.scrollLeft > 1);
    }

    updateCues();
    carousel.addEventListener("scroll", updateCues);
    window.addEventListener("resize", updateCues);

    return () => {
      carousel.removeEventListener("scroll", updateCues);
      window.removeEventListener("resize", updateCues);
    };
  }, [activeTab, search]);

  function scrollCarousel(ref, direction) {
    ref.current?.scrollBy({
      left: ref.current.clientWidth * 0.75 * direction,
      behavior: "smooth",
    });
  }

  return (
    <main className="tv3-screen">
      <header className="tv3-header">
        <button
          type="button"
          className="tv3-menu-button"
          aria-label="Menu"
          onClick={() => setNotice("Menu de navegação em desenvolvimento.")}
        >
          <Menu size={34} />
        </button>

        <nav className="tv3-navigation">
          {["Tela inicial", "Guia de conteúdos", "Programação completa"].map(
            (tab) => (
              <button
                key={tab}
                className={activeTab === tab ? "nav-link active" : "nav-link"}
                onClick={() => setActiveTab(tab)}
              >
                {tab}
              </button>
            )
          )}
        </nav>

        <div className="header-actions">
          <button
            className="tv3-search-button"
            aria-label="Pesquisar"
            onClick={() => setSearchOpen(!searchOpen)}
          >
            <Search size={22} />
          </button>
          <ProfileMenu />
        </div>
      </header>

      {searchOpen && (
        <div className="search-bar">
          <Search size={19} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Pesquisar conteúdos..."
            autoFocus
          />
          <button onClick={() => { setSearch(""); setSearchOpen(false); }}>
            Fechar
          </button>
        </div>
      )}

      {activeTab === "Tela inicial" && (
        <section className="channels-section">
          <div className="section-heading">
            <h2>Canais ao vivo</h2>
          </div>

          <div className="tv3-carousel">
            <div className="channels-row" ref={channelsRef}>
              {channels.map((channel) => (
                <button
                  key={channel.name}
                  className={`channel-card ${channel.color} ${
                    selectedChannel === channel.name ? "channel-selected" : ""
                  }`}
                  onClick={() => {
                    setSelectedChannel(channel.name);
                    setNotice(`Canal selecionado: ${channel.name}`);
                  }}
                >
                  <strong>
                    {channel.image ? (
                      <img
                        className="channel-logo"
                        src={channel.image}
                        alt=""
                      />
                    ) : (
                      channel.logo
                    )}
                  </strong>
                  {!channel.image && <span>{channel.name}</span>}
                </button>
              ))}
            </div>

            {hasPreviousChannels && (
              <button
                type="button"
                className="tv3-carousel-cue tv3-carousel-cue-previous"
                onClick={() => scrollCarousel(channelsRef, -1)}
                aria-label="Ver canais anteriores"
              >
                <ChevronLeft size={27} />
              </button>
            )}

            {hasMoreChannels && (
              <button
                type="button"
                className="tv3-carousel-cue tv3-carousel-cue-next"
                onClick={() => scrollCarousel(channelsRef, 1)}
                aria-label="Ver mais canais"
              >
                <ChevronRight size={27} />
              </button>
            )}
          </div>
        </section>
      )}

      {activeTab === "Guia de conteúdos" ? (
        <section className="guide-content-section">
          {channels.slice(0, 3).map((channel) => (
            <GuideChannelRow
              key={channel.name}
              channel={channel}
              items={[
                ...visibleContents,
                ...placeholderContents,
              ].map((item, itemIndex) => ({
                ...item,
                id: `${channel.name}-${item.id}-${itemIndex}`,
              }))}
            />
          ))}
        </section>
      ) : (
      <section className="content-section">
        <div className="section-heading">
          <h2>
            {activeTab === "Tela inicial"
              ? "Seus favoritos esperam por você"
              : activeTab === "Guia de conteúdos"
                ? "Explore os conteúdos"
                : "Em destaque na programação"}
          </h2>
        </div>

        <div className="tv3-carousel">
          <div className="content-grid tv3-content-grid" ref={contentsRef}>
            {[...visibleContents, ...placeholderContents].map((item) =>
              item.image ? (
                <button
                  key={item.id}
                  className="content-card tv3-content-card"
                  onClick={() => navigate(`/conteudo/${item.id}`)}
                  aria-label={item.title}
                >
                  <img className="content-image" src={item.image} alt="" />
                </button>
              ) : (
                <div
                  key={item.id}
                  className="content-card tv3-content-card content-placeholder"
                >
                  <span>{item.title}</span>
                </div>
              )
            )}
            {visibleContents.length === 0 && (
              <p>Nenhum conteúdo encontrado.</p>
            )}
          </div>

          {hasPreviousContents && (
            <button
              type="button"
              className="tv3-carousel-cue tv3-carousel-cue-previous"
              onClick={() => scrollCarousel(contentsRef, -1)}
              aria-label="Ver conteúdos anteriores"
            >
              <ChevronLeft size={27} />
            </button>
          )}

          {hasMoreContents && (
            <button
              type="button"
              className="tv3-carousel-cue tv3-carousel-cue-next"
              onClick={() => scrollCarousel(contentsRef, 1)}
              aria-label="Ver mais conteúdos"
            >
              <ChevronRight size={27} />
            </button>
          )}
        </div>
      </section>
      )}

      {notice && (
        <div className="notice" role="status">
          <span>{notice}</span>
          <button onClick={() => setNotice("")}>Fechar</button>
        </div>
      )}
    </main>
  );
}
