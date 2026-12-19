import { Home, History, Users, Settings, Info } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useSafeWalkLanguage } from '../context/LanguageContext';

export const NavBar = () => {
  const location = useLocation();
  const { t } = useSafeWalkLanguage();

  const navItems = [
    { icon: Home, label: t.nav.home, path: '/' },
    { icon: History, label: t.nav.history, path: '/history' },
    { icon: Users, label: t.nav.contacts, path: '/contacts' },
    { icon: Settings, label: t.nav.settings, path: '/settings' },
    { icon: Info, label: t.nav.about, path: '/about' },
  ];

  return (
    <nav className="w-full bg-white border-t border-border/50 shadow-sm pb-safe">
      <div className="flex items-center justify-around py-3 px-2">
        {navItems.map(({ icon: Icon, label, path }) => {
          const isActive = location.pathname === path;
          return (
            <Link
              key={path}
              to={path}
              className={`flex flex-col items-center gap-1 px-4 py-1 ${isActive
                ? 'text-primary'
                : 'text-muted-foreground'
                }`}
            >
              <Icon className={`w-6 h-6 ${isActive ? 'stroke-[2.5px]' : 'stroke-[1.5px]'}`} />
              <span className={`text-[10px] font-bold uppercase tracking-wide ${isActive ? 'opacity-100' : 'opacity-50'}`}>
                {label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
};
