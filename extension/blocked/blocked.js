const params = new URLSearchParams(location.search);
const host = params.get('host');
document.querySelector('#target').textContent = host || '접근이 제한되었습니다.';

if (params.get('purpose') === 'RESERVATION') {
  document.querySelector('#blocked-title').textContent = '예약 시간에 차단된 사이트';
  document.querySelector('.fc-reason').textContent = '설정한 시간대 제한이 적용 중입니다.';
  document.querySelector('.fc-button').textContent = 'FOCURVE 열기';
  document.querySelector('.fc-help').textContent = '예약 관리에서 종료 시각과 제한 설정을 확인할 수 있습니다.';
}

if (params.get('purpose') === 'QUOTA') {
  document.querySelector('#blocked-title').textContent = '사용시간 제한이 적용된 사이트';
  document.querySelector('.fc-reason').textContent = '오늘 설정한 사용시간에 도달했습니다.';
  document.querySelector('.fc-button').textContent = 'FOCURVE 열기';
  document.querySelector('.fc-help').textContent = '예약 관리에서 사용시간 제한의 적용 시간과 남은 한도를 확인할 수 있습니다.';
}

if (params.get('purpose') === 'ALWAYS') {
  document.querySelector('#blocked-title').textContent = '상시 차단 사이트';
  document.querySelector('.fc-reason').textContent = '이 사이트는 집중 여부와 관계없이 차단됩니다.';
  document.querySelector('.fc-button').textContent = 'FOCURVE 열기';
  document.querySelector('.fc-help').textContent = '사이트 관리에서 이 사이트의 접근 정책을 변경할 수 있습니다.';
}
