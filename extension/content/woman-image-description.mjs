const koreanPerson=/(?:여성|여자|여배우)(?:들)?(?:의|이|가|이자|인)?\s*(?:얼굴|인물|초상|프로필|셀카|사진|모습|모델|배우|몸매|댄스|비키니)|(?:인물|사진|초상)\s*(?:속|의)?\s*(?:여성|여자)|^(?:여성|여자|여배우)[\s.!?]*$/u;
const englishPerson=/\b(?:(?:portrait|photo|picture|image|selfie)\s+of\s+(?:a\s+|an\s+|the\s+)?(?:[a-z-]+\s+){0,3}(?:woman|women)|(?:woman|women)\s+(?:wearing|posing|standing|sitting|with)\b|female\s+(?:model|actor|athlete)|actress)\b|^(?:(?:a|an|the)\s+)?(?:(?:young|old|adult)\s+)?(?:woman|women)[\s.!?]*$/i;
const sexualizedDescription=/섹시|관능적|성인\s*화보|선정적\s*(?:사진|영상|화보)|\b(?:sexy|seductive|lingerie\s+model|erotic(?:a)?)\b/iu;

export function describesWomanImage(description){
 const text=description?.normalize('NFKC').replace(/\s+/g,' ').trim();
 return Boolean(text&&(koreanPerson.test(text)||englishPerson.test(text)));
}

export function describesRestrictedImage(description){
 return describesWomanImage(description)||sexualizedDescription.test(description?.normalize('NFKC')??'');
}

const educationalSearch=/성교육|성병|피임|보건|의학|건강|예방|\b(?:education|health|medical|contraception)\b/iu;

export function isSensitiveGoogleImageQuery(location){
 const {hostname,pathname,search}=location;
 if(pathname!=='/search'||!/^www\.google\.(?:com|co\.kr)$/.test(hostname))return false;
 const query=new URLSearchParams(search).get('q')?.normalize('NFKC').trim()??'';
 if(educationalSearch.test(query))return false;
 return /섹스|성인\s*화보|섹시\s*(?:한\s*)?(?:여자|여성|모델|사진|이미지|화보)|\b(?:porn(?:ography)?|erotic(?:a)?|sexy\s+(?:woman|women|model|photos?))\b/iu.test(query);
}

export function shouldMaskGoogleSearchThumbnail(image){
 const card=image.closest('[data-img-wrapper]')?.closest('[data-snc]')||
  image.closest('[data-preview-id][data-sv-cpt]');
 if(!card)return false;
 return !educationalSearch.test([image.alt,image.title,card.textContent].join(' ').normalize('NFKC'));
}

export function googleImageCardDescribesRestrictedImage(image){
 const {hostname,pathname,search}=image.ownerDocument.location;
 if(pathname!=='/search'||!/^www\.google\.(?:com|co\.kr)$/.test(hostname))return false;
 const wrapper=image.closest('[data-img-wrapper]');
 const card=wrapper?.closest('[data-snc]');
 if(!card)return false;
 for(const link of card.querySelectorAll(':scope > [data-snf] a')){
  if(wrapper.contains(link)||link.contains(wrapper))continue;
  const title=(link.querySelector('[data-snf]')?.textContent??link.textContent)?.trim();
  if(!title)continue;
  if(describesRestrictedImage(link.textContent))return true;
  if(!/^\S+\.(?:jpe?g|png|webp|avif)$/iu.test(title))return false;
  const params=new URLSearchParams(search);
  if(params.get('udm')!=='2'&&params.get('tbm')!=='isch')return false;
  try{
   const url=new URL(link.href);
   if(url.protocol!=='https:'||url.hostname===hostname)return false;
   // Filename-only results can still link directly to a descriptive product page.
   const path=decodeURIComponent(url.pathname).normalize('NFKC').replace(/[-_]+/g,' ');
   return sexualizedDescription.test(path)&&/\b(?:bikini|lingerie|thong)\b|비키니|란제리|티팬티/iu.test(path);
  }catch{return false;}
 }
 return false;
}

export function youtubeThumbnailTitle(image){
 const {hostname}=image.ownerDocument.location;
 if(!['www.youtube.com','youtube.com','m.youtube.com'].includes(hostname))return '';
 const thumb=image.closest('yt-thumbnail-view-model,ytd-thumbnail');
 if(!thumb||thumb.closest('yt-collection-thumbnail-view-model'))return '';
 const card=thumb.closest('yt-lockup-view-model,ytd-rich-grid-media,ytd-video-renderer,ytd-grid-video-renderer,ytd-compact-video-renderer');
 const title=card?.querySelector('yt-lockup-metadata-view-model h3,#video-title-link,#video-title');
 return title?.getAttribute('title')||title?.textContent?.trim()||'';
}

export function youtubeAdHeadline(image){
 const {hostname}=image.ownerDocument.location;
 if(!['www.youtube.com','youtube.com','m.youtube.com'].includes(hostname))return '';
 const adImage=image.closest('ad-image-view-model');
 const card=adImage?.closest('ytd-in-feed-ad-layout-renderer');
 return card?.querySelector('span[class*="Headline"]')?.textContent?.trim()||'';
}

export function describesRestrictedYouTubeAd(headline){
 const text=headline.normalize('NFKC');
 return describesWomanVideo(text)||/(?:^|[^\p{L}\p{N}])팬더\s*tv(?=$|[^\p{L}\p{N}])/iu.test(text);
}

export function describesWomanVideo(title){
 const text=title.normalize('NFKC').replace(/\s+/g,' ').trim();
 return describesRestrictedImage(text)||
  /(?:여성|여자)(?:들)?(?:의)?\s*(?:유튜버|크리에이터|스트리머|출연자|아이돌|일상|하루|브이로그|출근|운동|요가|댄서|댄스|영상)|여캠|여가수|걸그룹/iu.test(text)||
  /(?:여성이|여자가|여성들이|여자들이)\s+|(?:혼자\s*사는|\d{2}대)\s*(?:여성|여자)(?:\s|$)/u.test(text)||
  /\b(?:(?:women['’]s|female)\s+(?:vlog|fitness|dance|workout|yoga|creator|streamer)|vlog\s+(?:of|by|with)\s+(?:an?\s+|the\s+)?woman)\b/iu.test(text);
}
