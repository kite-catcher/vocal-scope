import unittest

import numpy as np

from acoustic_study import convolve, pcm16
from summarize_acoustics import compare, register_stats


class StudyTest(unittest.TestCase):
    def test_convolution_alignment_and_no_circular_echo(self):
        y = convolve(np.array([1., 2., 3.]), np.array([0., 1., .5]))
        np.testing.assert_allclose(y, [1., 2.5, 4.])

    def test_quantize(self):
        np.testing.assert_array_equal(pcm16(np.array([-2., 0., 1e-6, 2.])), [-1, 0, 0, 32767/32768])

    def test_reference_is_not_ground_truth(self):
        # A missed frame, a matching pitch, an octave mismatch, a new detection and a shared silence.
        self.assertEqual(compare([110, 110, 110, 0, 0], [0, 111, 220, 90, 0]),
                         dict(refVoiced=3, overlap=2, near=1, extra=1))
        with self.assertRaises(ValueError):
            compare([110, 110], [110])

    def test_other_classes_are_neither_hits_nor_flips(self):
        def entry(truth, pred):
            return dict(truth=truth, arms=dict(base=dict(pred=pred, strong=1, strongCounts={pred:1})))
        rows = [entry('chest','light_mix'), entry('chest','falsetto'), entry('falsetto','chest'),
                entry('chest','chest')]
        self.assertEqual(register_stats(rows,'base'),
                         dict(hits=1, chest=3, falsetto=1, chestHits=1, falsettoHits=0,
                              chestToFalsetto=1, falsettoToChest=1, wrongStrong=3))


if __name__ == '__main__':
    unittest.main()
