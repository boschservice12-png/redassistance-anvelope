<?php

namespace App\Controller;

use App\Entity\StorageTransaction;
use App\Entity\User;
use App\Repository\StorageTransactionRepository;
use App\Security\InvariantVoter;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Routing\Attribute\Route;

/**
 * Resursa gum_log — INSERT-ONLY. Doar POST (append) și GET (istoric).
 * Nu există PUT/DELETE: jurnalul de audit este imutabil prin design.
 */
#[Route('/api/log')]
final class LogController extends AbstractController
{
    public function __construct(
        private readonly StorageTransactionRepository $repo,
        private readonly EntityManagerInterface $em,
    ) {}

    /** POST /api/log → append. Rolul este snapshot din utilizatorul autentificat, nu din client. */
    #[Route('', name: 'log_append', methods: ['POST'])]
    public function append(Request $request): JsonResponse
    {
        /** @var User $u */
        $u = $this->getUser();
        $b = json_decode($request->getContent(), true) ?? [];

        $ev = (string) ($b['ev'] ?? '');
        $detail = $b['detail'] ?? null;

        // Invariant OVERRIDE: motivul (detail) e obligatoriu.
        $this->denyAccessUnlessGranted(
            InvariantVoter::WRITE_LOG,
            ['ev' => $ev, 'detail' => $detail]
        );

        $tx = new StorageTransaction(
            tenant: $u->getTenant(),
            setId: (string) ($b['set_id'] ?? ''),
            ev: $ev,
            byUser: $u->getUserIdentifier(),   // server-side, nu din client
            role: $u->primaryRole(),           // snapshot de rol imutabil
            detail: $detail,
            flag: $b['flag'] ?? null,
        );
        $this->em->persist($tx);
        $this->em->flush();

        return $this->json(['data' => $tx->toArray(), 'error' => null], 201);
    }

    /** GET /api/log?set_id=... → istoricul unui set, cronologic. */
    #[Route('', name: 'log_history', methods: ['GET'])]
    public function history(Request $request): JsonResponse
    {
        /** @var User $u */
        $u = $this->getUser();
        $setId = (string) $request->query->get('set_id', '');
        $rows = array_map(
            static fn (StorageTransaction $t) => $t->toArray(),
            $this->repo->historyFor($u->getTenant(), $setId)
        );
        return $this->json(['data' => $rows, 'error' => null]);
    }
}
