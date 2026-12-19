import React, { useState, useEffect } from 'react';
import { Volume2 } from 'lucide-react';
import { NavBar } from '../components/NavBar';
import { SafeWalkLang, useSafeWalkLanguage } from '../context/LanguageContext';

interface MainLayoutProps {
    children: React.ReactNode;
}

const MainLayout: React.FC<MainLayoutProps> = ({ children }) => {
    const [showNavBar, setShowNavBar] = useState(false);
    const { lang, setLang, t, speak } = useSafeWalkLanguage();

    useEffect(() => {
        // Check if user is onboarded
        const isOnboarded = localStorage.getItem('guardian_onboarded') === 'true';
        setShowNavBar(isOnboarded);

        // Listen for storage changes (when onboarding completes)
        const handleStorage = () => {
            const onboarded = localStorage.getItem('guardian_onboarded') === 'true';
            setShowNavBar(onboarded);
        };

        window.addEventListener('storage', handleStorage);

        // Also check on interval for same-tab changes
        const interval = setInterval(() => {
            const onboarded = localStorage.getItem('guardian_onboarded') === 'true';
            if (onboarded !== showNavBar) {
                setShowNavBar(onboarded);
            }
        }, 500);

        return () => {
            window.removeEventListener('storage', handleStorage);
            clearInterval(interval);
        };
    }, [showNavBar]);

    return (
        <div className="flex flex-col h-[100dvh] w-full overflow-hidden bg-background">
            <div className="shrink-0 flex items-center justify-end gap-1 px-3 py-1 bg-slate-900 text-white text-[11px] z-40">
                {(['en', 'te', 'hi'] as SafeWalkLang[]).map((code) => (
                    <button
                        key={code}
                        type="button"
                        onClick={() => setLang(code)}
                        aria-pressed={lang === code}
                        className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                            lang === code ? 'bg-sky-500 text-white' : 'text-slate-300 hover:bg-slate-800'
                        }`}
                    >
                        {code === 'en' ? 'EN' : code === 'te' ? 'తె' : 'हि'}
                    </button>
                ))}
                <button
                    type="button"
                    onClick={() => speak(t.sosSpeechAnnouncement)}
                    className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
                >
                    <Volume2 className="w-3 h-3" />
                    {t.speakLabel}
                </button>
            </div>
            <main className="flex-1 min-h-0 overflow-y-auto">
                {children}
            </main>

            {showNavBar && (
                <div className="shrink-0 z-30">
                    <NavBar />
                </div>
            )}
        </div>
    );
};

export default MainLayout;
