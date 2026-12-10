package kr.ac.kdu.focurve;

import java.util.List;
import org.junit.jupiter.api.Test;
import static kr.ac.kdu.focurve.CoordinatedFocusIntervals.*;
import static org.junit.jupiter.api.Assertions.*;

class CoordinatedFocusIntervalsTest {
 @Test void pauseIsExcludedAndTheAutomaticEndDoesNotCountOverrun(){
  var receipts=List.of(new Transition("START","RUNNING",1000,0),
   new Transition("PAUSE","PAUSED",2000,1001),new Transition("RESUME","RUNNING",3000,1001),
   new Transition("END","ENDED",4000,2001));
  assertEquals(List.of(new Run(1000,2000),new Run(3000,4000)),
   reconstruct(receipts,2000,1000,4000));
 }

 @Test void terminalRoundingStaysWithinTheSessionAcrossMidnight(){
  long midnight=java.time.Instant.parse("2026-11-29T15:00:00Z").toEpochMilli();
  long start=midnight-1_204_904;
  var history=List.of(new Transition("START","RUNNING",start,0),new Transition("END","ENDED",midnight,1_204_905));
  assertEquals(List.of(new Run(start,midnight)),reconstruct(history,1_204_905,start,midnight));
  assertEquals(List.of(new Run(start,start+1_200_000)),reconstruct(history,1_200_000,start,midnight));
  assertTrue(reconstruct(history,1_204_906,start,midnight).isEmpty());
 }

 @Test void MissingResumeAndClockDiscontinuityRemainUnconfirmed(){
  var start=new Transition("START","RUNNING",1000,0);
  var pause=new Transition("PAUSE","PAUSED",2000,1000);
  var end=new Transition("END","ENDED",4000,2000);
  assertTrue(reconstruct(List.of(start,pause,end),2000,1000,4000).isEmpty());
  assertTrue(reconstruct(List.of(start,end),2000,1000,4000).isEmpty());
 }
}
