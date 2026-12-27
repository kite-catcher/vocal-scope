import unittest

import numpy as np

from field_study import through
from field_summary import compare_tracks, register_counts


class FieldTest(unittest.TestCase):
    def test_pad_one_rounding_frame_only(self):
        scores = compare_tracks([0, 0, 110], [0, 222, 110], [0, 220, 110, 110])
        self.assertEqual(scores['new'], 1)
        self.assertEqual(scores['addedNear'], 1)
        self.assertEqual(scores['ref'], 3)
        self.assertEqual(scores['both'], 2)
        with self.assertRaises(ValueError):
            compare_tracks([0], [55], [55, 55, 55])

    def test_added_frame_has_three_possible_outcomes(self):
        scores = compare_tracks([0, 0, 0, 144], [300, 200, 220, 144], [0, 201, 110, 144])
        self.assertEqual([scores[k] for k in ['new','addedNear','addedFar','addedOnly']], [3,1,1,1])
        with self.assertRaises(ValueError):
            compare_tracks([110], [0], [110])

    def test_register_votes_are_not_frame_counts(self):
        rows = [dict(id='a',split='test',truth='falsetto',arms={'r2':{'pred':'chest'}}),
                dict(id='a',split='test',truth='falsetto',arms={'r2':{'pred':'light_mix'}})]
        stats = register_counts(rows,'r2')
        self.assertEqual((stats['f2c'],stats['falsetto'],stats['affected'],stats['hits']),(1,2,1,0))

    def test_response_is_peak_aligned_and_gain_limited(self):
        x = np.array([.95,.95,.95,-.95])
        y = through(x,np.array([0.,1.,0.]))
        np.testing.assert_allclose(x,y)
        self.assertLessEqual(float(np.max(np.abs(through(x,np.array([.1,1.,.9]))))),.999001)


if __name__=='__main__':
    unittest.main()
