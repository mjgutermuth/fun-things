#!/usr/bin/env python3
"""
Unit tests for CR-Tracker scrapers
"""

import unittest
import sys
import os
from datetime import datetime

# Add parent directory to path for imports
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from wiki_scraper import clean_text, parse_date, parse_runtime, sync_c4_cooldowns
from unittest import mock

import beacon_scraper
from beacon_scraper import (
    generate_schedule_urls, extract_beacon_content, normalize_live_show_title,
    parse_generic_title, parse_release_date_from_li, is_excluded_from_generic_fallback,
    is_manually_reworded_generic_duplicate,
    check_fetched_page, BlockedPageError, PageNotFoundError,
    tidy_display_fields, long_rest_story_key, merge_into_main_csv,
)
import csv
import tempfile


class TestWikiScraperHelpers(unittest.TestCase):
    """Tests for wiki_scraper helper functions"""

    def test_clean_text_removes_edit_tags(self):
        self.assertEqual(clean_text("Episode Title[edit]"), "Episode Title")

    def test_clean_text_removes_reference_numbers(self):
        self.assertEqual(clean_text("Episode Title[1][2]"), "Episode Title")

    def test_clean_text_strips_whitespace(self):
        self.assertEqual(clean_text("  Episode Title  "), "Episode Title")

    def test_clean_text_handles_empty(self):
        self.assertEqual(clean_text(""), "")
        self.assertEqual(clean_text(None), "")

    def test_parse_date_full_month(self):
        self.assertEqual(parse_date("January 16, 2026"), "2026-01-16")

    def test_parse_date_abbreviated_month(self):
        self.assertEqual(parse_date("Jan 16, 2026"), "2026-01-16")

    def test_parse_date_iso_format(self):
        self.assertEqual(parse_date("2026-01-16"), "2026-01-16")

    def test_parse_date_european_format(self):
        self.assertEqual(parse_date("16 January 2026"), "2026-01-16")

    def test_parse_date_handles_empty(self):
        self.assertEqual(parse_date(""), "")
        self.assertEqual(parse_date(None), "")

    def test_parse_runtime_full_format(self):
        self.assertEqual(parse_runtime("4:15:13"), "4:15:13")

    def test_parse_runtime_short_format(self):
        self.assertEqual(parse_runtime("45:30"), "45:30:00")

    def test_parse_runtime_handles_empty(self):
        self.assertEqual(parse_runtime(""), "")
        self.assertEqual(parse_runtime(None), "")


class TestBeaconScraperHelpers(unittest.TestCase):
    """Tests for beacon_scraper helper functions"""

    def test_generate_schedule_urls_finds_mondays(self):
        # Start on a Wednesday, should find the next Monday
        start = datetime(2024, 5, 8)  # Wednesday
        end = datetime(2024, 5, 15)   # Wednesday

        urls = generate_schedule_urls(start, end)

        # Should find Monday May 13
        dates = [date for date, url, source in urls]
        self.assertTrue(any(d.day == 13 and d.month == 5 for d in dates))

    def test_generate_schedule_urls_formats_correctly(self):
        start = datetime(2024, 5, 13)  # Monday
        end = datetime(2024, 5, 13)

        urls = generate_schedule_urls(start, end)

        # Check critrole.com URL format
        critrole_urls = [url for date, url, source in urls if source == 'critrole']
        self.assertTrue(any('may-13th-2024' in url for url in critrole_urls))

    def test_generate_schedule_urls_ordinal_suffixes(self):
        # Test 1st, 2nd, 3rd, 4th
        test_cases = [
            (datetime(2024, 7, 1), '1st'),   # July 1st
            (datetime(2024, 9, 2), '2nd'),   # Sept 2nd
            (datetime(2024, 6, 3), '3rd'),   # June 3rd
            (datetime(2024, 5, 6), '6th'),   # May 6th
        ]

        for start, expected_suffix in test_cases:
            urls = generate_schedule_urls(start, start)
            critrole_urls = [url for date, url, source in urls if source == 'critrole']
            if critrole_urls:
                self.assertTrue(
                    any(expected_suffix in url for url in critrole_urls),
                    f"Expected {expected_suffix} in URL for {start}"
                )


class TestBlockedPageDetection(unittest.TestCase):
    """A Cloudflare block must count as a failed fetch, not an empty schedule"""

    CHALLENGE = "<html><head><title>Attention Required! | Cloudflare</title></head></html>"
    REAL = "<html><head><title>Programming Schedule: Week of November 23rd, 2026 | Critical Role</title></head></html>"

    def test_real_page_passes(self):
        check_fetched_page(self.REAL, 200)

    def test_403_is_blocked(self):
        with self.assertRaises(BlockedPageError):
            check_fetched_page(self.CHALLENGE, 403)

    def test_challenge_page_with_200_is_blocked(self):
        with self.assertRaises(BlockedPageError):
            check_fetched_page("<title>Just a moment...</title>", 200)

    def test_404_is_missing_not_blocked(self):
        with self.assertRaises(PageNotFoundError):
            check_fetched_page("<title>Page not found</title>", 404)

    def test_scrape_reports_blocked_critrole_weeks_only(self):
        def fake_fetch(url, max_retries=3, timeout=30):
            if 'critrole.com' in url:
                return None, 'blocked'
            return None, 'missing'

        with mock.patch.object(beacon_scraper, 'fetch_url_with_retry', side_effect=fake_fetch), \
                mock.patch.object(beacon_scraper.time, 'sleep'):
            content, blocked = beacon_scraper.scrape_beacon_exclusives('2026-11-23', '2026-11-23')

        self.assertEqual(content, [])
        self.assertEqual(blocked, ['https://critrole.com/programming-schedule-week-of-november-23rd-2026/'])

    def test_scrape_404_week_is_not_reported(self):
        with mock.patch.object(beacon_scraper, 'fetch_url_with_retry', return_value=(None, 'missing')), \
                mock.patch.object(beacon_scraper.time, 'sleep'):
            _, blocked = beacon_scraper.scrape_beacon_exclusives('2026-11-30', '2026-11-30')

        self.assertEqual(blocked, [])


class TestSyncC4Cooldowns(unittest.TestCase):
    """Tests for standardizing Beacon-schedule Cooldown rows"""

    def _rows(self, main_title):
        return [
            {'show_type': 'Main Campaign', 'campaign': 'Campaign Four',
             'episode_number': '41', 'title': main_title},
            {'episode_id': 'Talk Show|Critical Role Cooldown|41|C4E41 Cooldown',
             'show_type': 'Talk Show', 'campaign': 'Critical Role Cooldown',
             'episode_number': '41', 'title': 'C4E41 Cooldown', 'arc': '', 'is_canon': ''},
        ]

    def test_uses_real_title_and_keeps_episode_id(self):
        rows = self._rows('True Nature')
        self.assertEqual(sync_c4_cooldowns(rows), 1)
        self.assertEqual(rows[1]['title'], 'Cooldown: (C4) True Nature')
        self.assertEqual(rows[1]['episode_number'], 'C4x41')
        self.assertEqual(rows[1]['arc'], 'Campaign Four')
        self.assertEqual(rows[1]['episode_id'], 'Talk Show|Critical Role Cooldown|41|C4E41 Cooldown')

    def test_waits_for_real_title_and_is_idempotent(self):
        rows = self._rows('Campaign 4 Episode 41')
        self.assertEqual(sync_c4_cooldowns(rows), 1)
        self.assertEqual(rows[1]['title'], 'C4E41 Cooldown')
        self.assertEqual(rows[1]['episode_number'], 'C4x41')
        self.assertEqual(sync_c4_cooldowns(rows), 0)

        rows[0]['title'] = 'True Nature'
        self.assertEqual(sync_c4_cooldowns(rows), 1)
        self.assertEqual(rows[1]['title'], 'Cooldown: (C4) True Nature')
        self.assertEqual(sync_c4_cooldowns(rows), 0)


class TestLongRest(unittest.TestCase):
    """The Long Rest: title from its own heading, real release day, no blurb"""

    # Mirrors the Nov 16 2026 schedule widget, which repeats the story list
    # (once plain, once numbered) - that used to produce two garbled rows.
    HTML = """
    <html><body>
    <div class="elementor-widget-container">
      <h3>The Long Rest | Rhyming &amp; Scheming</h3>
      <p>In this episode, our two stories will be:</p>
      <ol><li>Mischief and Moorbounders | Written by Nick Williams and George Primavera | Read by Aabria Iyengar</li>
          <li>The Quest for Cupcakes | Written by Keo Lacebal | Read by Sam Riegel</li></ol>
      <ul><li>Releases Sunday, November 22nd at 2pm Pacific on Beacon</li></ul>
    </div>
    <p>The Long Rest | Rhyming &amp; SchemingIn this episode, our two stories will be:
       1. Mischief and Moorbounders 2. The Quest for Cupcakes</p>
    </body></html>
    """

    def test_one_clean_item_with_release_day(self):
        content = extract_beacon_content(self.HTML, datetime(2026, 11, 16))
        long_rest = [c for c in content if c['series'] == 'The Long Rest']
        self.assertEqual(len(long_rest), 1)
        self.assertEqual(long_rest[0]['title'], 'Rhyming & Scheming')
        self.assertEqual(long_rest[0]['release_date'], '2026-11-22')

    def test_story_key_ignores_prefix_and_glued_blurb(self):
        old = ('The Long Rest | Rhyming & SchemingIn this episode, our two stories will be:'
               'Mischief and Moorbounders')
        self.assertEqual(long_rest_story_key(old), long_rest_story_key('Rhyming & Scheming'))

    def test_rescrape_skips_story_already_tracked_under_old_id(self):
        fields = ['episode_id', 'show_type', 'campaign', 'arc', 'episode_number', 'title',
                  'airdate', 'vod_url', 'wiki_url', 'runtime', 'watched', 'notes',
                  'has_cooldown', 'cooldown_date']
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'eps.csv')
            with open(path, 'w', newline='', encoding='utf-8') as f:
                writer = csv.DictWriter(f, fieldnames=fields)
                writer.writeheader()
                writer.writerow({
                    'episode_id': 'Webseries|The Long Rest||The Long Rest | Rhyming & SchemingIn this episode, ...',
                    'show_type': 'Webseries', 'campaign': 'The Long Rest', 'episode_number': '2',
                    'title': 'Rhyming & Scheming', 'airdate': '2026-11-22'})
            content = extract_beacon_content(self.HTML, datetime(2026, 11, 16))
            new_rows, _ = merge_into_main_csv(content, main_csv=path)
        self.assertEqual([r for r in new_rows if r['campaign'] == 'The Long Rest'], [])


class TestTidyDisplayFields(unittest.TestCase):
    """New rows get the tracker's display conventions; episode_id is untouched"""

    def _row(self, title, **extra):
        row = {'episode_id': f'raw|{title}', 'show_type': 'Webseries', 'campaign': '',
               'arc': '', 'episode_number': '', 'title': title}
        row.update(extra)
        return row

    def test_shattered_legends_episode(self):
        row = tidy_display_fields(self._row(
            'Shattered Legends (Critical Role X hololive production) | Episode 4', episode_number='4'))
        self.assertEqual((row['show_type'], row['campaign'], row['episode_number'], row['title']),
                         ('Miniseries', 'Shattered Legends', '4', 'Episode 4'))
        self.assertEqual(row['episode_id'],
                         'raw|Shattered Legends (Critical Role X hololive production) | Episode 4')

    def test_comma_style_cooldown(self):
        row = tidy_display_fields(self._row(
            'Critical Role Cooldown | Shattered Legends, Episode 4',
            show_type='Talk Show', campaign='Critical Role Cooldown'))
        self.assertEqual((row['campaign'], row['arc'], row['episode_number'], row['title']),
                         ('Critical Role Cooldown', 'Shattered Legends', '4',
                          'Cooldown: (Shattered Legends) Episode 4'))

    def test_pipe_style_cooldown(self):
        row = tidy_display_fields(self._row(
            'Critical Role Cooldown | Age of Umbra: Sallowlands | Episode 7',
            show_type='Talk Show', campaign='Critical Role Cooldown'))
        self.assertEqual(row['title'], 'Cooldown: (Age of Umbra: Sallowlands) Episode 7')
        self.assertEqual(row['arc'], 'Age of Umbra: Sallowlands')

    def test_backstage_pass(self):
        row = tidy_display_fields(self._row(
            "Grog's Holiday Adventure! | Beacon Backstage Pass: Texas Live Show 2026"))
        self.assertEqual(row['title'], "Backstage Pass – Grog's Holiday Adventure!: Texas Live Show 2026")

    def test_tale_gate(self):
        row = tidy_display_fields(self._row(
            'Episode 7 | Discussing Up To C4E44', campaign='Tale Gate', show_type='Talk Show'))
        self.assertEqual((row['episode_number'], row['title']), ('7', 'Discussing Up To C4E44'))

    def test_all_work_no_play_number(self):
        row = tidy_display_fields(self._row('Season 4, Episode 3', campaign='All Work No Play'))
        self.assertEqual(row['episode_number'], '3')

    def test_youtube_rerelease_excluded(self):
        self.assertTrue(is_excluded_from_generic_fallback(
            'Red Moon Requiem | Echoes of Exandria | London Live Show 2026 | YouTube'))
        self.assertFalse(is_excluded_from_generic_fallback(
            'Shattered Legends (Critical Role X hololive production) | Episode 4'))

    def test_unknown_series_left_alone(self):
        title = 'MTG Commander Showdown Sponsored by eBay Live | Bracket 1'
        self.assertEqual(tidy_display_fields(self._row(title))['title'], title)


class TestBeaconContentExtraction(unittest.TestCase):
    """Tests for beacon content extraction"""

    def test_extract_cooldown_content(self):
        html = """
        <html><body>
        <p>Critical Role Cooldown: Campaign 4, Episode 12</p>
        </body></html>
        """
        content = extract_beacon_content(html, datetime(2024, 5, 13))

        cooldowns = [c for c in content if c['series'] == 'Critical Role Cooldown']
        self.assertEqual(len(cooldowns), 1)
        self.assertEqual(cooldowns[0]['campaign'], 'Campaign 4')
        self.assertEqual(cooldowns[0]['episode_number'], '12')
        # week_date is a Monday; the Cooldown releases with Thursday's episode
        self.assertEqual(cooldowns[0]['release_date'], '2024-05-16')

    def test_extract_fireside_chat_with_guest(self):
        html = """
        <html><body>
        <p>Fireside Chat with Sam Riegel</p>
        </body></html>
        """
        content = extract_beacon_content(html, datetime(2024, 5, 13))

        firesides = [c for c in content if c['series'] == 'Fireside Chat']
        self.assertEqual(len(firesides), 1)
        self.assertIn('Sam', firesides[0]['title'])  # Regex captures first word after "with"

    def test_extract_weird_kids_episode(self):
        html = """
        <html><body>
        <p>Weird Kids Episode 5</p>
        </body></html>
        """
        content = extract_beacon_content(html, datetime(2024, 5, 13))

        weird_kids = [c for c in content if c['series'] == 'Weird Kids']
        self.assertEqual(len(weird_kids), 1)
        self.assertEqual(weird_kids[0]['episode_number'], '5')

    def test_extract_inside_mighty_nein(self):
        html = """
        <html><body>
        <p>Inside The Mighty Nein | Episodes 1-5</p>
        </body></html>
        """
        content = extract_beacon_content(html, datetime(2024, 5, 13))

        imn = [c for c in content if c['series'] == 'Inside The Mighty Nein']
        self.assertEqual(len(imn), 1)
        self.assertEqual(imn[0]['episode_number'], '1-5')

    def test_extract_no_content(self):
        html = """
        <html><body>
        <p>Just some random text with no beacon content</p>
        </body></html>
        """
        content = extract_beacon_content(html, datetime(2024, 5, 13))
        self.assertEqual(len(content), 0)


class TestLiveShowDedup(unittest.TestCase):
    """Tests for normalize_live_show_title, which folds away cosmetic reworking
    of a live show's title between weekly critrole.com schedule postings so the
    same release doesn't get added to the CSV twice."""

    def test_strips_critical_role_filler_segment(self):
        a = 'Oaths & Ash | Critical Role | Indianapolis Live Show 2025'
        b = 'Oaths & Ash | Indianapolis Live Show 2025'
        self.assertEqual(normalize_live_show_title(a), normalize_live_show_title(b))

    def test_keeps_cooldown_distinct_from_main_show(self):
        main = 'Oaths & Ash | Indianapolis Live Show 2025'
        cooldown = 'Critical Role Cooldown | Oaths & Ash | Indianapolis Live Show 2025'
        self.assertNotEqual(normalize_live_show_title(main), normalize_live_show_title(cooldown))

    def test_keeps_distinct_backstage_pieces_separate(self):
        vip_access = 'Darktow | Beacon Backstage Pass – VIP Access: Edinburgh Live Show 2026'
        road_to = 'Darktow | Beacon Backstage Pass – Road To Edinburgh Live Show 2026'
        self.assertNotEqual(normalize_live_show_title(vip_access), normalize_live_show_title(road_to))

    def test_keeps_main_show_distinct_from_cooldown_multi_segment(self):
        main = 'Darktow | | Echoes of Exandria | Edinburgh Live Show 2026'
        cooldown = 'Critical Role Cooldown | Darktow | Edinburgh Live Show 2026'
        self.assertNotEqual(normalize_live_show_title(main), normalize_live_show_title(cooldown))


class TestGenericFallback(unittest.TestCase):
    """Tests for the generic fallback pass (Pattern 13 in extract_beacon_content)
    that adds schedule content not caught by any of the other, series-specific
    patterns - covering the helpers it relies on, plus end-to-end behavior."""

    def test_parse_generic_title_episode(self):
        is_cooldown, series_key, ep = parse_generic_title('Age of Umbra: Sallowlands | Episode 4')
        self.assertFalse(is_cooldown)
        self.assertEqual(series_key, 'Age of Umbra: Sallowlands')
        self.assertEqual(ep, '4')

    def test_parse_generic_title_cooldown(self):
        is_cooldown, series_key, ep = parse_generic_title(
            'Critical Role Cooldown | Age of Umbra: Sallowlands | Episode 4')
        self.assertTrue(is_cooldown)
        self.assertEqual(series_key, 'Age of Umbra: Sallowlands')
        self.assertEqual(ep, '4')

    def test_parse_generic_title_non_standard(self):
        is_cooldown, series_key, ep = parse_generic_title('Age of Umbra: Sallowlands | Level Up!')
        self.assertFalse(is_cooldown)
        self.assertEqual(series_key, 'Age of Umbra: Sallowlands | Level Up!')
        self.assertEqual(ep, '')

    def test_parse_release_date_from_li_thursday(self):
        li = 'Airs Thursday, July 30th at 7pm Pacific on Twitch and YouTube'
        self.assertEqual(parse_release_date_from_li(li, datetime(2026, 7, 27)), '2026-07-30')

    def test_parse_release_date_from_li_no_weekday_falls_back_to_week_date(self):
        self.assertEqual(parse_release_date_from_li('no day mentioned here', datetime(2026, 7, 27)),
                          '2026-07-27')

    def test_excludes_third_party_shows(self):
        self.assertTrue(is_excluded_from_generic_fallback("Viva La Dirt League's Daggerheart: Azerim"))
        self.assertTrue(is_excluded_from_generic_fallback('Tales From The Stinky Dragon, Campaign 3: Kanon'))
        self.assertTrue(is_excluded_from_generic_fallback('UNEND Season 3'))
        self.assertTrue(is_excluded_from_generic_fallback('UNEND | Season 3 Roundtable'))
        self.assertTrue(is_excluded_from_generic_fallback('Critical Role Abridged'))
        self.assertTrue(is_excluded_from_generic_fallback('Something is coming…'))
        self.assertTrue(is_excluded_from_generic_fallback(
            'ACQ-INC E05 | Down the Yellow Brick Chute: Acquisitions Inc LIVE at PAX Unplugged 2026'))
        self.assertTrue(is_excluded_from_generic_fallback('Acquisitions Incorporated: The Series'))

    def test_does_not_exclude_bonus_content_of_in_scope_series(self):
        # Bonus/tutorial segments of an in-scope series aren't third-party -
        # they should still be added, just without an episode number.
        self.assertFalse(is_excluded_from_generic_fallback(
            'Get Your Sheet Together | Multiclassing in Daggerheart!'))
        self.assertFalse(is_excluded_from_generic_fallback(
            'Age of Umbra: Sallowlands | Level Up!'))

    def test_manually_reworded_generic_duplicate_matches_known_rows(self):
        self.assertTrue(is_manually_reworded_generic_duplicate(
            'Age of Umbra: Sallowlands | Episode 1', '1'))
        self.assertTrue(is_manually_reworded_generic_duplicate(
            'Critical Role Cooldown | Age of Umbra: Sallowlands | Episode 2', '2'))
        self.assertTrue(is_manually_reworded_generic_duplicate(
            'Age of Umbra: Sallowlands | Episode 6', '6'))
        self.assertTrue(is_manually_reworded_generic_duplicate(
            '[PROJEKT] Funball | Echoes of Exandria | Berlin Live Show 2026', ''))
        self.assertTrue(is_manually_reworded_generic_duplicate(
            'Tale Gate | Discussing Up To C4E31', ''))
        self.assertTrue(is_manually_reworded_generic_duplicate(
            'Episode 4 | Discussing Up To C4E31', ''))

    def test_manually_reworded_generic_duplicate_does_not_match_unlisted_episode(self):
        # Episode 7 hasn't been manually cleaned up, so it must NOT be
        # treated as a duplicate - it should still get added normally.
        self.assertFalse(is_manually_reworded_generic_duplicate(
            'Age of Umbra: Sallowlands | Episode 7', '7'))

    def test_fallback_adds_unrecognized_series(self):
        html = """
        <html><body>
        <div class="elementor-widget-container">
          <h3><strong>Age of Umbra: Sallowlands | Episode 4</strong></h3>
          <p>description</p>
          <ul>
            <li><strong><em>Airs Thursday, July 30th at 7pm Pacific on Twitch and YouTube</em></strong></li>
          </ul>
        </div>
        </body></html>
        """
        content = extract_beacon_content(html, datetime(2026, 7, 27))
        matches = [c for c in content if c['series'] == 'Age of Umbra: Sallowlands']
        self.assertEqual(len(matches), 1)
        self.assertEqual(matches[0]['episode_number'], '4')
        self.assertEqual(matches[0]['release_date'], '2026-07-30')

    def test_fallback_skips_content_already_claimed_by_weird_kids_pattern(self):
        html = """
        <html><body>
        <div class="elementor-widget-container">
          <h3><strong>Weird Kids</strong></h3>
          <p>description</p>
          <ul>
            <li><strong><em>Episode 20 releases Tuesday, July 28th at 10am Pacific on YouTube</em></strong></li>
          </ul>
        </div>
        </body></html>
        """
        content = extract_beacon_content(html, datetime(2026, 7, 27))
        # Weird Kids' own pattern (Pattern 3) should claim this - the fallback
        # must not also add a second, differently-shaped row for it.
        weird_kids_rows = [c for c in content if 'weird kids' in c['title'].lower()
                           or c['series'] == 'Weird Kids']
        self.assertEqual(len(weird_kids_rows), 1)

    def test_fallback_excludes_third_party_widget(self):
        html = """
        <html><body>
        <div class="elementor-widget-container">
          <h3><strong>Viva La Dirt League's Daggerheart: Azerim</strong></h3>
          <p>description</p>
          <ul>
            <li><strong><em>Episode 29 releases Tuesday, July 28th at 12am Pacific on Beacon</em></strong></li>
          </ul>
        </div>
        </body></html>
        """
        content = extract_beacon_content(html, datetime(2026, 7, 27))
        self.assertEqual(len(content), 0)


class TestDataValidation(unittest.TestCase):
    """Tests for data validation (placeholder for validate_data.py tests)"""

    def test_placeholder(self):
        # Will be expanded when validate_data.py is created
        pass


if __name__ == '__main__':
    unittest.main()
