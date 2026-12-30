import companionUrl from '../../../assets/workbot-companion.png';

export default function WorkBotMark({ size }: { size: number }) {
  return <img className="workbot-mark" src={companionUrl} width={size} height={size} alt="" draggable={false} />;
}
