import unittest

from PIL import Image

from scripts.ign_imagery_coverage import course_is_opaque


class CoverageTest(unittest.TestCase):
    def test_full_course_requires_opaque_pixels(self):
        full = Image.new("L", (256, 256), 255)
        partial = full.copy()
        partial.putpixel((20, 20), 127)
        empty = Image.new("L", (256, 256), 0)
        course = {(0, 0): {(10, 20), (20, 20), (30, 20)}}

        for alpha, covered in [(full, True), (partial, False), (empty, False)]:
            with self.subTest(covered=covered, alpha=alpha.getextrema()):
                self.assertIs(course_is_opaque(course, lambda _key: alpha), covered)
