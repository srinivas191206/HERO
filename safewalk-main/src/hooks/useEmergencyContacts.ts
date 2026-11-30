import { useState, useEffect, useCallback } from 'react';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import type { EmergencyContact } from '@/types/emergency';
import { toast } from 'sonner';

const LOCAL_CONTACTS_KEY = 'guardian_emergency_contacts';

const readLocalContacts = (): EmergencyContact[] => {
  try {
    const raw = localStorage.getItem(LOCAL_CONTACTS_KEY);
    return raw ? (JSON.parse(raw) as EmergencyContact[]) : [];
  } catch {
    return [];
  }
};

const writeLocalContacts = (items: EmergencyContact[]) => {
  try {
    localStorage.setItem(LOCAL_CONTACTS_KEY, JSON.stringify(items));
  } catch (err) {
    console.warn('Failed to persist local emergency contacts:', err);
  }
};

export const useEmergencyContacts = () => {
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [loading, setLoading] = useState(true);

  // Load contacts from Supabase when signed in, otherwise from localStorage
  const fetchContacts = useCallback(async () => {
    try {
      if (isSupabaseConfigured) {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { data, error } = await supabase
            .from('contacts')
            .select('*')
            .eq('user_id', user.id);

          if (error) throw error;

          const mappedContacts: EmergencyContact[] = (data || []).map(c => ({
            id: c.id,
            name: c.name,
            phone: c.phone,
            relationship: c.relationship,
          }));

          setContacts(mappedContacts);
          writeLocalContacts(mappedContacts);
          return;
        }
      }

      setContacts(readLocalContacts());
    } catch (e) {
      console.error('Error fetching contacts:', e);
      setContacts(readLocalContacts());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchContacts();
  }, [fetchContacts]);

  const addContact = useCallback(async (contact: Omit<EmergencyContact, 'id'>) => {
    try {
      if (isSupabaseConfigured) {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { data, error } = await supabase
            .from('contacts')
            .insert({
              user_id: user.id,
              name: contact.name,
              phone: contact.phone,
              relationship: contact.relationship,
            })
            .select()
            .single();

          if (error) throw error;

          const newContact: EmergencyContact = {
            id: data.id,
            name: data.name,
            phone: data.phone,
            relationship: data.relationship,
          };

          setContacts(prev => {
            const next = [...prev, newContact];
            writeLocalContacts(next);
            return next;
          });
          toast.success('Contact saved to cloud');
          return newContact;
        }
      }

      const hasLocalUser = Boolean(localStorage.getItem('guardian_user'));
      if (!hasLocalUser && isSupabaseConfigured) {
        toast.error('You must be logged in to add contacts');
        return;
      }

      const localContact: EmergencyContact = {
        id: crypto.randomUUID(),
        name: contact.name,
        phone: contact.phone,
        relationship: contact.relationship,
      };
      setContacts(prev => {
        const next = [...prev, localContact];
        writeLocalContacts(next);
        return next;
      });
      toast.success('Emergency contact saved');
      return localContact;
    } catch (e: any) {
      console.error('Error adding contact:', e);
      toast.error('Failed to save contact: ' + e.message);
      throw e;
    }
  }, []);

  const updateContact = useCallback(async (id: string, updates: Partial<EmergencyContact>) => {
    setContacts(prev => {
      const next = prev.map(c => (c.id === id ? { ...c, ...updates } : c));
      writeLocalContacts(next);
      return next;
    });

    try {
      if (!isSupabaseConfigured) return;
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const dbUpdates: any = {};
      if (updates.name) dbUpdates.name = updates.name;
      if (updates.phone) dbUpdates.phone = updates.phone;
      if (updates.relationship) dbUpdates.relationship = updates.relationship;

      const { error } = await supabase
        .from('contacts')
        .update(dbUpdates)
        .eq('id', id);

      if (error) throw error;
    } catch (e) {
      console.error('Error updating contact:', e);
      toast.error('Failed to update contact');
      fetchContacts();
    }
  }, [fetchContacts]);

  const deleteContact = useCallback(async (id: string) => {
    setContacts(prev => {
      const next = prev.filter(c => c.id !== id);
      writeLocalContacts(next);
      return next;
    });

    try {
      if (!isSupabaseConfigured) {
        toast.success('Contact deleted');
        return;
      }
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        toast.success('Contact deleted');
        return;
      }

      const { error } = await supabase
        .from('contacts')
        .delete()
        .eq('id', id);

      if (error) throw error;
      toast.success('Contact deleted');
    } catch (e) {
      console.error('Error deleting contact:', e);
      toast.error('Failed to delete contact');
      fetchContacts();
    }
  }, [fetchContacts]);

  return {
    contacts,
    loading,
    addContact,
    updateContact,
    deleteContact,
    hasMinimumContacts: contacts.length >= 2,
  };
};
