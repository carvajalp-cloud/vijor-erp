import { GuidePage, guideMetadata, guideParams } from "@/components/guide-page";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => guideParams("ciberseguridad");
export const generateMetadata = ({ params }: Props) => guideMetadata("ciberseguridad", params);

export default function Page({ params }: Props) {
  return <GuidePage section="ciberseguridad" params={params} />;
}
