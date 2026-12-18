
import { useCallback, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  UserRound,
  Accessibility,
  Settings,
  Film,
  Info,
} from "lucide-react";
import { useBackShortcut } from "../hooks/useBackShortcut";
import { useRemoteNavigation } from "../hooks/useRemoteNavigation";

import {
  getProfiles,
  getActiveProfile,
  saveProfiles,
} from "../utils/profileStorage";

export default function ProfileSettings() {
    const navigate = useNavigate();
    const goBack = useCallback(() => navigate("/tv3"), [navigate]);

    useBackShortcut(goBack);
    useRemoteNavigation();

    const [profiles, setProfiles] = useState(() => getProfiles());

    const [activeId] = useState(
        () => getActiveProfile()?.id
    );

    const [activeTab, setActiveTab] = useState("Perfil");

    const profile = profiles.find((item) => item.id === activeId);

    if (!profile) {
        return <main className="settings-screen">Perfil não encontrado.</main>;
    }

    function updateProfile(field, value) {
        const updated = profiles.map((item) =>
        item.id === activeId
            ? { ...item, [field]: value }
            : item
        );

        setProfiles(updated);
        saveProfiles(updated);
    }

    function updateSetting(field, value) {
        const updated = profiles.map((item) =>
        item.id === activeId
            ? {
                ...item,
                settings: {
                ...item.settings,
                [field]: value,
                },
            }
            : item
        );

        setProfiles(updated);
        saveProfiles(updated);
    }

    function Toggle({ label, checked, onChange }) {
        return (
        <div className="setting-toggle-row">
            <span>{label}</span>

            <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            className={`toggle-switch ${checked ? "toggle-on" : ""}`}
            onClick={() => onChange(!checked)}
            >
            <span />
            </button>
        </div>
        );
    }

    const tabs = [
        { name: "Perfil", icon: UserRound },
        { name: "Acessibilidade", icon: Accessibility },
        { name: "Configurações", icon: Settings },
        { name: "Conteúdo", icon: Film },
    ];

    return (
        <main className="settings-screen">
        <header className="settings-header">
            <h1>Configurações do perfil</h1>

            <button
            className="switch-profile-button"
            onClick={() => navigate("/perfis")}
            >
            Trocar de perfil
            <UserRound size={18} />
            </button>
        </header>

        <div className="settings-layout">
            <aside className="settings-sidebar">
            <div className="settings-user">
                <div className="settings-avatar">
                <UserRound size={34} />
                </div>

                <div>
                <small>Olá,</small>
                <strong>{profile.name}</strong>
                </div>
            </div>

            <nav className="settings-menu">
                {tabs.map(({ name, icon: Icon }) => (
                <button
                    key={name}
                    className={activeTab === name ? "settings-tab active" : "settings-tab"}
                    onClick={() => setActiveTab(name)}
                >
                    <Icon size={18} />
                    {name}
                </button>
                ))}
            </nav>
            </aside>

            <section className="settings-panel">
            {activeTab === "Perfil" && (
                <>
                <div className="profile-summary">
                    <div>
                    <span>Nome:</span>
                    <strong>{profile.name}</strong>
                    </div>

                    <div>
                    <span>E-mail:</span>
                    <strong>{profile.email || "Não informado"}</strong>
                    </div>

                    <div>
                    <span>Telefone:</span>
                    <strong>{profile.phone || "Não informado"}</strong>
                    </div>
                </div>

                <div className="profile-fields">
                    <div className="field-group">
                    <label htmlFor="profile-name">Editar nome</label>
                    <input
                        id="profile-name"
                        value={profile.name}
                        placeholder="Novo nome"
                        onChange={(event) =>
                        updateProfile("name", event.target.value)
                        }
                    />
                    </div>

                    <div className="field-group">
                    <label htmlFor="profile-email">Editar e-mail</label>
                    <input
                        id="profile-email"
                        type="email"
                        value={profile.email || ""}
                        placeholder="Novo e-mail"
                        onChange={(event) =>
                        updateProfile("email", event.target.value)
                        }
                    />
                    </div>

                    <div className="field-group">
                    <label htmlFor="profile-phone">Editar telefone</label>
                    <input
                        id="profile-phone"
                        type="tel"
                        value={profile.phone || ""}
                        placeholder="Novo telefone"
                        onChange={(event) =>
                        updateProfile("phone", event.target.value)
                        }
                    />
                    </div>
                </div>
                </>
            )}

            {activeTab === "Acessibilidade" && (
                <>
                <div className="accessibility-settings">
                    <Toggle
                    label="Ativar legendas por padrão"
                    checked={profile.settings.captionsEnabled}
                    onChange={(value) =>
                        updateSetting("captionsEnabled", value)
                    }
                    />

                    <div className="language-setting">
                    <label htmlFor="caption-language">
                        Idioma padrão das legendas
                    </label>

                    <select
                        id="caption-language"
                        value={profile.settings.captionLanguage}
                        disabled={!profile.settings.captionsEnabled}
                        onChange={(event) =>
                        updateSetting("captionLanguage", event.target.value)
                        }
                    >
                        <option>Português (Brasil)</option>
                        <option>Inglês</option>
                        <option>Espanhol</option>
                    </select>
                    </div>

                    <Toggle
                    label="Ativar língua de sinais por padrão"
                    checked={profile.settings.signLanguageEnabled}
                    onChange={(value) =>
                        updateSetting("signLanguageEnabled", value)
                    }
                    />

                    <Toggle
                    label="Ativar audiodescrição por padrão"
                    checked={profile.settings.audioDescriptionEnabled}
                    onChange={(value) =>
                        updateSetting("audioDescriptionEnabled", value)
                    }
                    />
                </div>

                <div className="settings-info">
                    <Info size={19} />
                    <span>
                    Essas preferências serão aplicadas como padrão
                    aos conteúdos que disponibilizarem os recursos.
                    </span>
                </div>
                </>
            )}

            {activeTab === "Configurações" && (
                <div className="settings-placeholder">
                <Settings size={35} />
                <h2>Configurações gerais</h2>
                <p>
                    As configurações gerais do perfil serão desenvolvidas
                    em uma próxima etapa.
                </p>
                </div>
            )}

            {activeTab === "Conteúdo" && (
                <div className="settings-placeholder">
                <Film size={35} />
                <h2>Preferências de conteúdo</h2>
                <p>
                    As preferências de conteúdo serão desenvolvidas
                    em uma próxima etapa.
                </p>
                </div>
            )}
            </section>
        </div>
        </main>
    );
}
