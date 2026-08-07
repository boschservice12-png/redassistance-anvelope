<?php

namespace App\Repository;

use App\Entity\StorageTransaction;
use App\Entity\Tenant;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

class StorageTransactionRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, StorageTransaction::class);
    }

    /** @return StorageTransaction[] */
    public function historyFor(Tenant $t, string $setId): array
    {
        return $this->findBy(
            ['tenant' => $t, 'setId' => $setId],
            ['createdAt' => 'ASC']
        );
    }
}
