package kr.ac.kdu.focurve;
import org.junit.jupiter.api.Test;
import java.time.Instant;import java.util.*;
import static org.assertj.core.api.Assertions.*;
class MemberConfirmedRunTest {
 static final long BASE=Instant.parse("2026-11-11T15:00:00Z").toEpochMilli();
 MemberConfirmedRun.Run r(String id,long a,long b){return new MemberConfirmedRun.Run(id,Instant.ofEpochMilli(BASE+a),Instant.ofEpochMilli(BASE+b));}
 Long sum(long budget,long a,long b,MemberConfirmedRun.Run...rows){return MemberConfirmedRun.duration(List.of(rows),budget,BASE+a,BASE+b);}
 @Test void absentIsNullButObservedZeroRemainsZero(){assertThat(sum(100,0,100)).isNull();assertThat(sum(100,0,100,r("zero",0,0))).isZero();}
 @Test void pauseAndUnconfirmedGapAreNotInvented(){assertThat(sum(100,0,100,r("first",0,10),r("resumed",50,70))).isEqualTo(30L);}
 @Test void repeatSnapshotsAndOrderAreIdempotent(){var a=r("a",0,10);var b=r("b",20,30);assertThat(sum(100,0,100,b,a,a)).isEqualTo(sum(100,0,100,a,b));}
 @Test void duplicateConflictAndOverlapRejectEvenAfterBudgetExhaustion(){assertThatThrownBy(()->sum(1,0,100,r("a",0,10),r("a",0,11))).hasMessage("RUN_ID_CONFLICT");assertThatThrownBy(()->sum(1,0,100,r("a",0,10),r("b",5,20))).hasMessage("RUN_OVERLAP");}
 @Test void overrunIsCappedBeforeRangeClipping(){assertThat(sum(20,15,100,r("a",0,10),r("b",15,40))).isEqualTo(10L);assertThat(sum(20,25,100,r("a",0,10),r("b",15,40))).isZero();}
 @Test void kstMidnightAdjacentRangesPreserveTotal(){var a=r("a",-1000,2000);assertThat(sum(10000,-1000,0,a)+sum(10000,0,2000,a)).isEqualTo(sum(10000,-1000,2000,a));assertThat(sum(10000,2000,3000,a)).isZero();}
 @Test void lateConfirmedHorizonReplacesRatherThanAppends(){assertThat(sum(100,0,100,r("a",0,10))).isEqualTo(10L);assertThat(sum(100,0,100,r("a",0,20))).isEqualTo(20L);}
 @Test void invalidHorizonDoesNotBecomeMeasuredZero(){assertThatThrownBy(()->sum(100,0,100,r("a",20,10))).hasMessage("RUN_ROW_UNCONFIRMED");}
}
