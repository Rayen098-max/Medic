import React, { createContext, useContext, useEffect, useState } from 'react';
import { supabase } from '../utils/db';

const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // If supabase is not configured (e.g. missing env vars), stop loading immediately
    if (!supabase) {
      setLoading(false);
      return;
    }

    // Fetch initial session
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setUser(session?.user ?? null);
      if (session?.user) {
        fetchProfile(session.user.id);
      } else {
        setLoading(false);
      }
    });

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setSession(prev => (prev?.access_token === session?.access_token ? prev : session));
      setUser(prev => (prev?.id === session?.user?.id ? prev : (session?.user ?? null)));
      if (session?.user) {
        // Only set loading to true if this is an explicit sign in.
        // Removed setLoading(true) here because it causes the entire app
        // to unmount when the browser tab regains focus and Supabase fires a session event.
        fetchProfile(session.user.id);
      } else {
        setProfile(null);
        setLoading(false);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const fetchProfile = async (userId) => {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single();
        
      if (error) throw error;
      setProfile(prev => {
        if (prev && prev.id === data?.id && prev.role === data?.role && prev.full_name === data?.full_name && prev.email === data?.email) {
          return prev;
        }
        return data;
      });
    } catch (error) {
      console.error('Error fetching user profile:', error);
    } finally {
      setLoading(false);
    }
  };

  const value = {
    session,
    user,
    profile,
    loading,
    signOut: () => {
      try {
        sessionStorage.removeItem('medic_tasks_owner_id');
        sessionStorage.removeItem('medic_tasks_view_mode');
        sessionStorage.removeItem('medic_tasks_selected_month');
        sessionStorage.removeItem('medic_tasks_selected_date');
        sessionStorage.removeItem('medic_tasks_expanded_row');
      } catch {}
      return supabase.auth.signOut();
    },
  };

  return (
    <AuthContext.Provider value={value}>
      {!loading && children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => {
  return useContext(AuthContext);
};
