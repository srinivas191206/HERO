import React, { useState, useEffect } from 'react';
import { NavBar } from '../components/NavBar';

interface MainLayoutProps {
    children: React.ReactNode;
}

const MainLayout: React.FC<MainLayoutProps> = ({ children }) => {
    const [showNavBar, setShowNavBar] = useState(false);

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
