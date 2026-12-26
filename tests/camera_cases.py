# place, true azimuth, true pitch, true field of view, compass error, tilt error, may the app say "no clear match"?
CASES = [((43.3845, -5.8705), 118, 2.0, 66, 7, 1.0, False),     # Naranco, towards the main range
         ((43.4370, -5.1950), 135, 2.0, 60, -11, -1.5, False),  # El Fitu, towards the Picos de Europa
         ((43.2890, -5.1300), 150, 12.0, 60, -9, -1.5, True)]   # one straight slope: it slides along itself
