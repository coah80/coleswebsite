import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';

export interface SocialLink {
  id: string;
  name: string;
  handle: string;
  url: string;
  description: string | null;
  display_order: number;
}

const GITHUB_SOCIAL_LINK: SocialLink = {
  id: 'github-coah80',
  name: 'GitHub',
  handle: 'coah80',
  url: 'https://github.com/coah80',
  description: 'my github',
  display_order: 1,
};

const FALLBACK_SOCIAL_LINKS: SocialLink[] = [
  {
    id: 'fallback-kofi',
    name: 'Ko-Fi',
    handle: 'colevr',
    url: 'https://ko-fi.com/colevr',
    description: 'Donate to me, Commission me, or check out my portfolio!',
    display_order: 0,
  },
  {
    id: 'fallback-twitch',
    name: 'Twitch',
    handle: '@coahlive',
    url: 'https://www.twitch.tv/coahlive',
    description: 'i go live here sometimes',
    display_order: 2,
  },
  {
    id: 'fallback-youtube',
    name: 'YouTube',
    handle: 'coah80',
    url: 'https://www.youtube.com/@coah80',
    description: 'my youtube, maybe ill post some day...',
    display_order: 3,
  },
  {
    id: 'fallback-steam',
    name: 'Steam',
    handle: 'colevr',
    url: 'https://steamcommunity.com/id/colevryt/',
    description: 'my steam',
    display_order: 4,
  },
  {
    id: 'fallback-tiktok',
    name: 'TikTok',
    handle: 'coah.80',
    url: 'https://www.tiktok.com/@coah.80',
    description: 'my tiktok',
    display_order: 5,
  },
  {
    id: 'fallback-twitter',
    name: 'Twitter',
    handle: 'coah80',
    url: 'https://x.com/coah80',
    description: 'my twitter',
    display_order: 6,
  },
  {
    id: 'fallback-discord',
    name: 'Discord',
    handle: 'coah80',
    url: 'https://discord.gg/VZKzu63qJ3',
    description: 'my discord server',
    display_order: 7,
  },
  {
    id: 'fallback-email',
    name: 'Email',
    handle: 'coah@coah80.com',
    url: 'mailto:coah@coah80.com',
    description: 'business, sponsors, and questions',
    display_order: 8,
  },
];

const getPlatformColors = (name: string, url: string) => {
  const key = `${name} ${url}`.toLowerCase();

  if (key.includes('youtube')) return { solid: '#ff0000', accent: '#ff4b4b' };
  if (key.includes('twitch')) return { solid: '#9146ff', accent: '#a970ff' };
  if (key.includes('github')) return { solid: '#c9d1d9', accent: '#8b949e' };
  if (key.includes('discord')) return { solid: '#5865f2', accent: '#7983f5' };
  if (key.includes('steam')) return { solid: '#66c0f4', accent: '#86cef7' };
  if (key.includes('tiktok')) return { solid: '#fe2c55', accent: '#ff6f8c' };
  if (key.includes('ko-fi') || key.includes('kofi')) return { solid: '#13c3ff', accent: '#64d9ff' };
  if (key.includes('twitter') || key.includes('x.com')) return { solid: '#1d9bf0', accent: '#63b9f7' };
  if (key.includes('mail')) return { solid: '#0ea5e9', accent: '#67c7f4' };

  return { solid: '#bac2de', accent: '#7f849c' };
};

const normalizeSocialLinks = (links: SocialLink[]) =>
  links.map((link) => {
    const key = `${link.name} ${link.url}`.toLowerCase();
    if (key.includes('discord')) {
      return {
        ...link,
        url: 'https://discord.gg/VZKzu63qJ3',
      };
    }

    if (!key.includes('tiktok')) return link;

    return {
      ...link,
      handle: 'coah.80',
      url: 'https://www.tiktok.com/@coah.80',
    };
  });

export function useSocialLinks() {
  const [socialLinks, setSocialLinks] = useState<SocialLink[]>(normalizeSocialLinks(FALLBACK_SOCIAL_LINKS));

  useEffect(() => {
    let isMounted = true;

    const fetchLinks = async () => {
      const { data, error } = await supabase
        .from('social_links')
        .select('*')
        .eq('is_published', true)
        .order('display_order', { ascending: true });

      if (!isMounted || error || !data?.length) return;
      setSocialLinks(normalizeSocialLinks(data));
    };

    fetchLinks();

    return () => {
      isMounted = false;
    };
  }, []);

  const displayedSocialLinks = useMemo(() => {
    const hasGithub = socialLinks.some((link) => {
      const key = `${link.name} ${link.url}`.toLowerCase();
      return key.includes('github');
    });

    if (hasGithub) return socialLinks;

    return [...socialLinks, GITHUB_SOCIAL_LINK].sort((a, b) => a.display_order - b.display_order);
  }, [socialLinks]);

  return useMemo(() => displayedSocialLinks.map(link => {
    const colors = getPlatformColors(link.name, link.url);
    return { ...link, solid: colors.solid, borderColor: colors.accent };
  }), [displayedSocialLinks]);
}
