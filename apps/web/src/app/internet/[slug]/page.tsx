import { GuidePage, guideMetadata, guideParams } from "@/components/guide-page";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => guideParams("internet");
export const generateMetadata = ({ params }: Props) => guideMetadata("internet", params);

export default function Page({ params }: Props) {
  return <GuidePage section="internet" params={params} />;
}
