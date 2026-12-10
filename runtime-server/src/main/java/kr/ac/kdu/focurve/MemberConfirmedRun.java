package kr.ac.kdu.focurve;

import java.time.Instant;
import java.util.*;

/** Read-only projection of already accepted CONFIRMED RUN rows, not a clock/producer. */
final class MemberConfirmedRun {
 record Run(String id,Instant start,Instant until){}
 static Long duration(List<Run> input,long budget,long from,long to){
  if(budget<0||from>=to)throw new IllegalArgumentException("RUN_RANGE_UNCONFIRMED");
  if(input.isEmpty())return null; // no confirmed measurement is not measured zero
  Map<String,Run> unique=new HashMap<>();
  for(Run row:input){
   if(row==null||row.id()==null||row.id().isBlank()||row.start()==null||row.until()==null||row.until().isBefore(row.start()))throw new IllegalArgumentException("RUN_ROW_UNCONFIRMED");
   Run old=unique.putIfAbsent(row.id(),row);
   if(old!=null&&!old.equals(row))throw new IllegalArgumentException("RUN_ID_CONFLICT");
  }
  List<Run> rows=new ArrayList<>(unique.values());rows.sort(Comparator.comparing(Run::start).thenComparing(Run::id));
  long remaining=budget,sum=0,previousEnd=Long.MIN_VALUE;
  for(Run row:rows){
   long start=row.start().toEpochMilli(),end=row.until().toEpochMilli();
   // Same-session overlap is rejected by MemberIntervals.merge as well. Never
   // silently union corrupt rows or count one period twice.
   if(start<previousEnd)throw new IllegalArgumentException("RUN_OVERLAP");
   previousEnd=end;
   long admitted=Math.min(remaining,Math.subtractExact(end,start));
   long cappedEnd=Math.addExact(start,admitted);
   sum=Math.addExact(sum,Math.max(0,Math.min(cappedEnd,to)-Math.max(start,from)));
   remaining-=admitted; // earlier confirmed time consumes budget outside the query too
  }
  return sum;
 }
}
