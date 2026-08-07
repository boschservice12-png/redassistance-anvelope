<?php

namespace App\Controller;

use App\Entity\TireSet;
use App\Entity\User;
use App\Repository\TireSetRepository;
use App\Security\InvariantVoter;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Routing\Attribute\Route;

/**
 * Resursa gum_sets. Răspunsurile păstrează forma Supabase { data, error }
 * pe care o așteaptă shim-ul din frontend.
 */
#[Route('/api/sets')]
final class SetsController extends AbstractController
{
    public function __construct(
        private readonly TireSetRepository $repo,
        private readonly EntityManagerInterface $em,
    ) {}

    /** GET /api/sets → { data:[{id,data}], error:null } */
    #[Route('', name: 'sets_list', methods: ['GET'])]
    public function list(): JsonResponse
    {
        /** @var User $u */
        $u = $this->getUser();
        $rows = array_map(
            static fn (TireSet $s) => ['id' => $s->getId(), 'data' => $s->getData()],
            $this->repo->findByTenant($u->getTenant())
        );
        return $this->json(['data' => $rows, 'error' => null]);
    }

    /** PUT /api/sets/{id} → upsert. Impune invariantele de status înainte de scriere. */
    #[Route('/{id}', name: 'sets_upsert', methods: ['PUT'], requirements: ['id' => '[^/]+'])]
    public function upsert(string $id, Request $request): JsonResponse
    {
        /** @var User $u */
        $u = $this->getUser();
        $body = json_decode($request->getContent(), true) ?? [];
        $data = $body['data'] ?? [];

        $set = $this->repo->findOneBy(['id' => $id, 'tenant' => $u->getTenant()]);
        $isNew = $set === null;
        if ($isNew) {
            $set = new TireSet($id, $u->getTenant());
        }

        // Invariante server-side: OVERRIDE / DELIVER / STORE nu pot fi ocolite din UI.
        $prevStatus = $set->getStatus();
        $nextStatus = $data['status'] ?? $prevStatus;
        $this->denyAccessUnlessGranted(
            InvariantVoter::WRITE_SET,
            ['set' => $set, 'data' => $data, 'prev' => $prevStatus, 'next' => $nextStatus]
        );

        $set->apply($data);
        $this->em->persist($set);
        $this->em->flush();

        return $this->json([
            'data' => ['id' => $set->getId(), 'data' => $set->getData()],
            'error' => null,
        ], $isNew ? 201 : 200);
    }
}
