import {Component,type ReactNode} from "react";

export class StatisticsErrorBoundary extends Component<{children:ReactNode},{failed:boolean}> {
 state={failed:false};
 static getDerivedStateFromError(){return {failed:true};}
 render(){
  if(this.state.failed)return <section className="page statistics-current">
   <h3>통계 분석</h3>
   <p role="alert">통계 화면을 표시하지 못했습니다. <code>UI_RENDER_ERROR</code></p>
   <button type="button" onClick={()=>window.location.reload()}>페이지 새로고침</button>
  </section>;
  return this.props.children;
 }
}
