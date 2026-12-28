package com.chezteam.devicelink;
public final class BeatEstimateTest {
 public static void main(String[] args) {
  long[] seconds = {5,10,30,60};
  double[] expected = {5806.08,2903.04,967.68,483.84};
  for (int i=0;i<seconds.length;i++)
   if (Math.abs(BeatEstimate.kilobytesPerDay(seconds[i])-expected[i])>0.00001) throw new AssertionError();
  try { BeatEstimate.kilobytesPerDay(0); throw new AssertionError(); }
  catch (IllegalArgumentException expectedError) {}
  System.out.println("BeatEstimate: 4 intervals and invalid interval PASS");
 }
}
