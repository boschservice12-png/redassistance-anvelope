<?php

namespace App\Controller;

use App\Entity\ServiceMeta;
use App\Entity\User;
use App\Repository\ServiceMetaRepository;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Routing\Attribute\Route;

/**
 * Resursa gum_meta — un singur rând per tenant (VEHICLES, PARAMS, PROG, SIDC).
 * GET întoarce { data: { data: {...} } } — dublul „data" e intenționat: shim-ul
 * frontend citește m.data.data, exact ca la .single() în Supabase.
 */
#[Route('/api/meta')]
final class MetaController extends AbstractController
{
    public function __construct(
        private readonly ServiceMetaRepository $repo,
        private readonly EntityManagerInterface $em,
    ) {}

    /** GET /api/meta → { data: { id:'meta', data:{...} }, error:null } */
    #[Route('', name: 'meta_get', methods: ['GET'])]
    public function get(): JsonResponse
    {
        /** @var User $u */
        $u = $this->getUser();
        $meta = $this->repo->findForTenant($u->getTenant());
        return $this->json([
            'data' => $meta
                ? ['id' => 'meta', 'data' => $meta->getData()]
                : null,
            'error' => null,
        ]);
    }

    /** PUT /api/meta → upsert configurația tenantului. */
    #[Route('', name: 'meta_upsert', methods: ['PUT'])]
    public function upsert(Request $request): JsonResponse
    {
        /** @var User $u */
        $u = $this->getUser();
        $body = json_decode($request->getContent(), true) ?? [];
        $data = $body['data'] ?? [];

        $meta = $this->repo->findForTenant($u->getTenant());
        if ($meta === null) {
            $meta = new ServiceMeta($u->getTenant());
        }
        $meta->apply($data);
        $this->em->persist($meta);
        $this->em->flush();

        return $this->json([
            'data' => ['id' => 'meta', 'data' => $meta->getData()],
            'error' => null,
        ]);
    }
}
