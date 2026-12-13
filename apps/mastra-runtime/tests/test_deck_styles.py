"""Run with the image's Python: python3 -m unittest discover -s tests -p test_deck_styles.py."""

import importlib.util
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

from PIL import Image
from pptx import Presentation
from pptx.enum.text import PP_ALIGN

SKILLS = Path(__file__).resolve().parents[1] / "default-skills"
sys.path.insert(0, str(SKILLS / "pptx/scripts"))
from design_deck import DesignDeck
from deck_kit import cjk_region
from check_layout import check
from pptx.oxml.ns import qn


def load_html(root=SKILLS / "html-design"):
    spec = importlib.util.spec_from_file_location("html_deck", root / "scripts/create_deck.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class DeckStylesTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name)
        # A solid raster is a test fixture for aspect ratios, not a deck visual.
        self.image = self.path / "wide.png"
        Image.new("RGB", (800, 200), "navy").save(self.image)

    def tearDown(self):
        self.temp.cleanup()

    def test_all_directions_keep_native_content_and_fit(self):
        for style in ("editorial", "signal", "documentary"):
            with self.subTest(style=style):
                deck = DesignDeck(style)
                deck.cover("Operations\nat scale", "Leadership offsite", image=self.image)
                deck.stats("Costs fell.\nVolume grew.", [("18%", "Lower cost"), ("2.4×", "Throughput"), ("0", "Missed SLAs")])
                deck.chart("Growth in\nevery quarter", ["Q1", "Q2"], {"Before": [12, 14], "Now": [15, 18]}, metric="+29%", takeaway="Q2 vs previous year", unit="Revenue, ¥ million")
                deck.closing("Three\ndecisions", [("Returns", "Approve the pilot."), ("Coverage", "Fund two shifts."), ("Scheduler", "Pick by November 15.")])
                path = self.path / (style + ".pptx")
                deck.save(path)
                result = Presentation(path)
                self.assertEqual(len(result.slides), 4)
                self.assertTrue(all(s.shapes.title is not None for s in result.slides))
                self.assertTrue(all(p.alignment == PP_ALIGN.LEFT for s in result.slides for p in s.shapes.title.text_frame.paragraphs))
                charts = [s.chart for s in result.slides[2].shapes if s.has_chart]
                self.assertEqual(len(charts), 1)
                self.assertEqual(list(charts[0].series[1].values), [15, 18])
                self.assertEqual(charts[0].value_axis.minimum_scale, 0)
                self.assertEqual(check(str(path), .3)["issues"], [])

    def test_cover_photo_is_cropped_without_distortion(self):
        deck = DesignDeck("documentary")
        slide = deck.cover("Field report", image=self.image)
        picture = next(s for s in slide.shapes if s.shape_type == 13)
        visible_ratio = (800 * (1 - picture.crop_left - picture.crop_right)) / (200 * (1 - picture.crop_top - picture.crop_bottom))
        self.assertAlmostEqual(visible_ratio, picture.width / picture.height, places=3)

    def test_cjk_directions_use_explicit_locale_and_display_fonts(self):
        for lang, region in (("ja", "JP"), ("zh-CN", "SC"), ("zh-TW", "TC"), ("zh-Hant", "TC")):
            for style in ("editorial", "signal", "documentary"):
                with self.subTest(lang=lang, style=style):
                    deck = DesignDeck(style, lang=lang)
                    cover = deck.cover("業務改善\n下一步", image=self.image)
                    expected = f"Noto {'Serif' if style == 'editorial' else 'Sans'} CJK {region}"
                    for paragraph in cover.shapes.title.text_frame.paragraphs:
                        for run in paragraph.runs:
                            self.assertEqual(run._r.get_or_add_rPr().find(qn("a:ea")).get("typeface"), expected)
                            self.assertEqual(run._r.get_or_add_rPr().get("lang"), {"JP": "ja-JP", "SC": "zh-CN", "TC": "zh-TW"}[region])
                            self.assertFalse(run.font.italic)
                    body = deck.stats("成果", [("18%", "成本"), ("2.4×", "数量")])
                    label = next(s for s in body.shapes if s.has_text_frame and s.text == "成本")
                    self.assertEqual(label.text_frame.paragraphs[0].runs[0]._r.get_or_add_rPr().find(qn("a:ea")).get("typeface"), f"Noto Sans CJK {region}")
                    chart_slide = deck.chart("結果", ["東京", "京都"], {"売上": [1, 2]})
                    chart = next(s.chart for s in chart_slide.shapes if s.has_chart)
                    self.assertEqual(chart.font.name, f"Noto Sans CJK {region}")
        self.assertEqual(cjk_region("zh-Hans-TW"), "SC")
        self.assertEqual(cjk_region("zh-Hant-CN"), "TC")
        self.assertEqual(cjk_region("zh-HK"), "TC")
        self.assertIsNone(cjk_region("en"))

    def test_invalid_input_is_rejected_and_negative_chart_values_survive(self):
        with self.assertRaises(ValueError):
            DesignDeck("unknown")
        with self.assertRaises(ValueError):
            DesignDeck("documentary").cover("No image")
        with self.assertRaises(ValueError):
            DesignDeck().stats("Empty", [])
        with self.assertRaises(ValueError):
            DesignDeck().chart("Mismatch", ["Q1"], {"A": [1, 2]})
        slide = DesignDeck().chart("Mixed values", ["A", "B"], {"Net": [-3, 5]})
        chart = next(s.chart for s in slide.shapes if s.has_chart)
        self.assertIsNone(chart.value_axis.minimum_scale)
        self.assertEqual(list(chart.series[0].values), [-3, 5])

    def test_html_skill_works_in_isolation_and_embeds_assets(self):
        copy = self.path / "html-only"
        shutil.copytree(SKILLS / "html-design", copy)
        module = load_html(copy)
        for style in module.STYLES:
            output = module.create(style, self.image, '</aside><script>alert("x")</script>', 'ja" onload="bad')
            self.assertEqual(output.count('<article class="slide '), 4)
            self.assertIn("data:font/ttf;base64,", output)
            self.assertNotIn("__IMAGE__", output)
            self.assertIn("&lt;script&gt;alert", output)
            self.assertNotIn('lang="ja" onload=', output)
            self.assertNotIn('src="http', output)
            self.assertNotIn('src="assets/', output)
            self.assertIn("window.deckAudit", output)
        with self.assertRaises(ValueError):
            module.create("documentary")
        self.assertNotIn("__IMAGE__", module.create("editorial"))
        bad_image = self.path / "photo.svg"
        bad_image.write_text('<svg onload="alert(1)"/>')
        with self.assertRaises(ValueError):
            module.create("documentary", bad_image)

    def test_both_skills_carry_identical_fonts_and_licenses(self):
        a, b = (SKILLS / skill / "assets/fonts" for skill in ("pptx", "html-design"))
        self.assertEqual({p.name for p in a.iterdir()}, {p.name for p in b.iterdir()})
        for font in a.iterdir():
            self.assertEqual(font.read_bytes(), (b / font.name).read_bytes(), font.name)
        self.assertEqual(len(list(a.glob("*-OFL.txt"))), 3)


if __name__ == "__main__":
    unittest.main()
