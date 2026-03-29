import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';

type SeedUser = {
  id: string;
  name: string;
  email: string;
  role: string;
};

type UserContextValue = {
  seedUsers: SeedUser[];
  activeUser: SeedUser | null;
  setActiveUserId: (id: string) => void;
};

const UserContext = createContext<UserContextValue>({
  seedUsers: [],
  activeUser: null,
  setActiveUserId: () => undefined
});

export function UserProvider({ children }: { children: React.ReactNode }) {
  const [seedUsers, setSeedUsers] = useState<SeedUser[]>([]);
  const [activeUserId, setActiveUserId] = useState<string>('');

  useEffect(() => {
    api<SeedUser[]>('/api/meta/seed-users')
      .then((users) => {
        setSeedUsers(users);
        if (users.length > 0) {
          setActiveUserId(users[0].id);
        }
      })
      .catch((error) => {
        console.error('Failed to load seed users', error);
      });
  }, []);

  const activeUser = useMemo(
    () => seedUsers.find((user) => user.id === activeUserId) || null,
    [seedUsers, activeUserId]
  );

  return (
    <UserContext.Provider
      value={{
        seedUsers,
        activeUser,
        setActiveUserId
      }}
    >
      {children}
    </UserContext.Provider>
  );
}

export function useUser() {
  return useContext(UserContext);
}