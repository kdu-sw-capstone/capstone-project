package kr.ac.kdu.focurve;
import org.junit.jupiter.api.Test;import java.time.Instant;import java.util.*;
import static org.assertj.core.api.Assertions.*;
class MemberHourlyConfirmedRunTest {
 final long day=Instant.parse("2026-11-11T15:00:00Z").toEpochMilli();
 MemberConfirmedRun.Run r(String id,long a,long b){return new MemberConfirmedRun.Run(id,Instant.ofEpochMilli(day+a),Instant.ofEpochMilli(day+b));}
 Long[] h(long budget,long from,long to,MemberConfirmedRun.Run...rows){return MemberHourlyConfirmedRun.hours(List.of(rows),budget,day+from,day+to);}
 long total(Long[] h){return Arrays.stream(h).filter(Objects::nonNull).mapToLong(Long::longValue).sum();}
 @Test void noRowsDoesNotInventTwentyFourZeroHours(){assertThat(Arrays.stream(h(60000,0,86400000)).allMatch(Objects::isNull)).isTrue();}
 @Test void kstMidnightAndHourBoundarySplitConservesExistingDuration(){var run=r("a",-10000,20000);var hours=h(60000,-86400000,86400000,run);assertThat(hours[23]).isEqualTo(10000L);assertThat(hours[0]).isEqualTo(20000L);assertThat(total(hours)).isEqualTo(MemberConfirmedRun.duration(List.of(run),60000,day-86400000,day+86400000));assertThat(hours[1]).isNull();}
 @Test void sameHourAcrossDaysSumsWithoutFillingGaps(){var hours=h(60000,0,2*86400000,r("a",1000,11000),r("b",86401000,86411000));assertThat(hours[0]).isEqualTo(20000L);assertThat(hours[1]).isNull();}
 @Test void rangeClippingConsumesPriorBudgetAndExcludesOverrun(){var hours=h(20000,10000,100000,r("a",0,15000),r("b",20000,50000));assertThat(hours[0]).isEqualTo(10000L);}
 @Test void duplicatesIdempotentConflictsAndOverlapReject(){var a=r("a",0,1000);assertThat(total(h(10000,0,10000,a,a))).isEqualTo(1000);assertThatThrownBy(()->h(10000,0,10000,a,r("a",0,2000))).hasMessage("RUN_ID_CONFLICT");assertThatThrownBy(()->h(10000,0,10000,a,r("b",500,2000))).hasMessage("RUN_OVERLAP");}
 @Test void pauseGapAndLateHorizonAreNotAccumulatedIntoOldSnapshot(){assertThat(total(h(60000,0,100000,r("a",0,1000),r("b",5000,6000)))).isEqualTo(2000);assertThat(total(h(60000,0,100000,r("a",0,2000)))).isEqualTo(2000);}
 @Test void zeroLengthStoredRowIsNotCoverageAndExclusiveEndExcluded(){var value=h(60000,0,10000,r("a",0,0));assertThat(value[0]).isZero();assertThat(Arrays.stream(h(60000,0,10000,r("b",10000,10000))).allMatch(Objects::isNull)).isTrue();}
}
