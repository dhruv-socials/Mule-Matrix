import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { UserRole } from '../../types';
import { api } from '../../api/client';

interface NavbarProps {
  currentRole: UserRole;
  onRoleChange: (role: UserRole) => void;
  onResetData: () => void;
  isResetting?: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({ currentRole, onRoleChange, onResetData, isResetting = false }) => {
  const [bankCount, setBankCount] = useState<number | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    api
      .getBanks()
      .then((banks) => setBankCount(banks.length))
      .catch(() => setOffline(true));
  }, []);

  const seg = (active: boolean) =>
    `px-4 py-2 rounded-md text-sm font-medium transition-colors ${
      active ? 'bg-black text-white' : 'text-neutral-600 hover:text-black'
    }`;

  return (
    <header className="no-print h-16 shrink-0 bg-white border-b border-line px-8 flex items-center justify-between">
      <div className="flex items-center gap-2.5 text-[15px]">
        <span className={`h-2 w-2 rounded-full ${offline ? 'bg-red-500' : 'bg-flame-500'}`} />
        <span className="font-medium">
          {offline ? 'Backend offline' : bankCount == null ? 'Connecting' : `${bankCount} banks connected`}
        </span>
        <span className="text-mute">Synthetic data</span>
      </div>

      <div className="flex items-center gap-3">
        <button onClick={onResetData} disabled={isResetting} className="btn-ghost !py-2">
          <RefreshCw className={`w-4 h-4 ${isResetting ? 'animate-spin' : ''}`} />
          Reset demo
        </button>

        <div className="flex items-center gap-1 bg-neutral-100 p-1 rounded-lg" role="group" aria-label="Role">
          <button
            onClick={() => onRoleChange('investigator')}
            aria-pressed={currentRole === 'investigator'}
            className={seg(currentRole === 'investigator')}
          >
            Investigator
          </button>
          <button
            onClick={() => onRoleChange('reviewer')}
            aria-pressed={currentRole === 'reviewer'}
            className={seg(currentRole === 'reviewer')}
          >
            Compliance reviewer
          </button>
        </div>
      </div>
    </header>
  );
};
