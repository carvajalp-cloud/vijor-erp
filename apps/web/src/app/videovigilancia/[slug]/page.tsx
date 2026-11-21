import { GuidePage, guideMetadata, guideParams } from "@/components/guide-page";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => guideParams("videovigilancia");
export const generateMetadata = ({ params }: Props) => guideMetadata("videovigilancia", params);

export default function Page({ params }: Props) {
  return <GuidePage section="videovigilancia" params={params} />;
}
